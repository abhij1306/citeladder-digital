import {
  clippedText,
  LIMITS,
  teamMessageSchema,
  type AlertChannel,
  type TeamMessage,
  type TeamMessageState,
} from "@citeladder/core";
import { and, asc, eq, inArray, lt, or, sql } from "drizzle-orm";
import type { Database } from "./connection.ts";
import { alertRecipients, teamMessages } from "./alert-schema.ts";

export type ClaimedMessage = {
  readonly id: string;
  readonly channel: AlertChannel;
  readonly address: string;
  readonly message: TeamMessage;
  readonly attempts: number;
};

const minutesBefore = (now: Date, minutes: number) => new Date(now.getTime() - minutes * 60_000);

const stillWanted = or(
  eq(teamMessages.kind, "test"),
  and(eq(teamMessages.kind, "alert"), alertRecipients.alerts),
  and(eq(teamMessages.kind, "daily_summary"), alertRecipients.dailySummary),
);

export async function closeUnfinishedMessages(db: Database, clientId: string, now: Date): Promise<number> {
  const interrupted = await db
    .update(teamMessages)
    .set({
      state: "failed",
      error: "Sending was interrupted, so it may or may not have arrived. It is not sent again.",
      updatedAt: now,
    })
    .where(
      and(
        eq(teamMessages.clientId, clientId),
        eq(teamMessages.state, "sending"),
        lt(teamMessages.updatedAt, minutesBefore(now, LIMITS.teamMessageStaleMinutes)),
      ),
    )
    .returning({ id: teamMessages.id });
  const expired = await db
    .update(teamMessages)
    .set({ state: "failed", error: sql`coalesce(${teamMessages.error}, 'Not sent within a day.')`, updatedAt: now })
    .where(
      and(
        eq(teamMessages.clientId, clientId),
        eq(teamMessages.state, "queued"),
        lt(teamMessages.createdAt, minutesBefore(now, LIMITS.teamMessageMaxAgeHours * 60)),
      ),
    )
    .returning({ id: teamMessages.id });
  const unwanted = await db
    .update(teamMessages)
    .set({ state: "failed", error: "Switched off before it was sent.", updatedAt: now })
    .from(alertRecipients)
    .where(
      and(
        eq(teamMessages.clientId, clientId),
        eq(teamMessages.state, "queued"),
        eq(alertRecipients.id, teamMessages.recipientId),
        sql`not (${stillWanted})`,
      ),
    )
    .returning({ id: teamMessages.id });
  return interrupted.length + expired.length + unwanted.length;
}

export async function claimMessages(db: Database, clientId: string, now: Date): Promise<ClaimedMessage[]> {
  const open = db
    .select({ id: teamMessages.id })
    .from(teamMessages)
    .where(and(eq(teamMessages.clientId, clientId), eq(teamMessages.state, "queued")))
    .orderBy(asc(teamMessages.createdAt), asc(teamMessages.id))
    .limit(LIMITS.teamMessageBatch)
    .for("update", { skipLocked: true });
  const claimed = await db
    .update(teamMessages)
    .set({ state: "sending", attempts: sql`${teamMessages.attempts} + 1`, updatedAt: now })
    .from(alertRecipients)
    .where(and(inArray(teamMessages.id, open), eq(alertRecipients.id, teamMessages.recipientId), stillWanted))
    .returning({
      id: teamMessages.id,
      channel: alertRecipients.channel,
      address: alertRecipients.address,
      message: teamMessages.message,
      attempts: teamMessages.attempts,
    });
  return claimed.map((row) => ({ ...row, message: teamMessageSchema.parse(row.message) }));
}

export type SendOutcome =
  { readonly kind: "sent" } | { readonly kind: "refused" | "retry" | "unknown"; readonly reason: string };

function outcomeNote(outcome: SendOutcome): string | null {
  switch (outcome.kind) {
    case "sent":
      return null;
    case "refused":
    case "retry":
      return outcome.reason;
    case "unknown":
      return clippedText(
        `It may or may not have arrived, so it is not sent again. ${outcome.reason}`,
        LIMITS.errorChars,
      );
    default: {
      const unreachable: never = outcome;
      return unreachable;
    }
  }
}

export async function recordSend(
  db: Database,
  sent: {
    readonly clientId: string;
    readonly claimed: ClaimedMessage;
    readonly outcome: SendOutcome;
    readonly now: Date;
  },
): Promise<TeamMessageState> {
  const { claimed, outcome } = sent;
  const again = outcome.kind === "retry" && claimed.attempts < LIMITS.teamMessageAttempts;
  const unsent = again ? "queued" : "failed";
  const state = outcome.kind === "sent" ? "sent" : unsent;
  await db
    .update(teamMessages)
    .set({
      state,
      error: outcomeNote(outcome),
      updatedAt: sent.now,
    })
    .where(
      and(eq(teamMessages.clientId, sent.clientId), eq(teamMessages.id, claimed.id), eq(teamMessages.state, "sending")),
    );
  return state;
}

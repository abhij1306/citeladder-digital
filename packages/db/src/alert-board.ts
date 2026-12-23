import {
  LIMITS,
  type AlertChannel,
  type AlertRecipientChange,
  type AlertRule,
  type AlertSetting,
  type AlertSettings,
  type NewAlertRecipient,
  type TeamMessage,
  type TeamMessageKind,
  type TeamMessageState,
} from "@citeladder/core";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { clientAlertSettings } from "./alerts.ts";
import type { Database } from "./connection.ts";
import { alertRecipients, alertRules, alerts, teamMessages } from "./alert-schema.ts";

export type AlertRow = {
  readonly id: string;
  readonly rule: AlertRule;
  readonly title: string;
  readonly detail: string;
  readonly path: string;
  readonly createdAt: Date;
};

export type LastTeamMessage = {
  readonly kind: TeamMessageKind;
  readonly state: TeamMessageState;
  readonly error: string | null;
  readonly updatedAt: Date;
};

export type AlertRecipientRow = {
  readonly id: string;
  readonly channel: AlertChannel;
  readonly address: string;
  readonly alerts: boolean;
  readonly dailySummary: boolean;
  readonly last: LastTeamMessage | null;
};

export type AlertBoard = {
  readonly recent: readonly AlertRow[];
  readonly recipients: readonly AlertRecipientRow[];
  readonly settings: AlertSettings;
};

export async function alertBoard(db: Database, clientId: string): Promise<AlertBoard> {
  const [recent, recipients, latest, settings] = await Promise.all([
    db
      .select({
        id: alerts.id,
        rule: alerts.rule,
        title: alerts.title,
        detail: alerts.detail,
        path: alerts.path,
        createdAt: alerts.createdAt,
      })
      .from(alerts)
      .where(eq(alerts.clientId, clientId))
      .orderBy(desc(alerts.createdAt), asc(alerts.rule), asc(alerts.title))
      .limit(LIMITS.alertRowsShown),
    db
      .select({
        id: alertRecipients.id,
        channel: alertRecipients.channel,
        address: alertRecipients.address,
        alerts: alertRecipients.alerts,
        dailySummary: alertRecipients.dailySummary,
      })
      .from(alertRecipients)
      .where(eq(alertRecipients.clientId, clientId))
      .orderBy(asc(alertRecipients.channel), asc(alertRecipients.address))
      .limit(LIMITS.alertRecipients),
    db
      .selectDistinctOn([teamMessages.recipientId], {
        recipientId: teamMessages.recipientId,
        kind: teamMessages.kind,
        state: teamMessages.state,
        error: teamMessages.error,
        updatedAt: teamMessages.updatedAt,
      })
      .from(teamMessages)
      .where(eq(teamMessages.clientId, clientId))
      .orderBy(teamMessages.recipientId, desc(teamMessages.createdAt)),
    clientAlertSettings(db, clientId),
  ]);
  const last = new Map(latest.map(({ recipientId, ...message }) => [recipientId, message]));
  return { recent, settings, recipients: recipients.map((row) => ({ ...row, last: last.get(row.id) ?? null })) };
}

export type AddedRecipient =
  { readonly kind: "created"; readonly id: string } | { readonly kind: "exists" } | { readonly kind: "full" };

export function addAlertRecipient(
  db: Database,
  clientId: string,
  recipient: NewAlertRecipient,
): Promise<AddedRecipient> {
  const { channel, address, alerts: wantsAlerts, dailySummary } = recipient;
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`alert_recipients:${clientId}`}))`);
    if ((await tx.$count(alertRecipients, eq(alertRecipients.clientId, clientId))) >= LIMITS.alertRecipients) {
      return { kind: "full" };
    }
    const [row] = await tx
      .insert(alertRecipients)
      .values({ clientId, channel, address, alerts: wantsAlerts, dailySummary })
      .onConflictDoNothing({ target: [alertRecipients.clientId, alertRecipients.channel, alertRecipients.address] })
      .returning({ id: alertRecipients.id });
    return row === undefined ? { kind: "exists" } : { kind: "created", id: row.id };
  });
}

export type RecipientRef = { readonly clientId: string; readonly id: string };

const isRecipient = (ref: RecipientRef) =>
  and(eq(alertRecipients.clientId, ref.clientId), eq(alertRecipients.id, ref.id));

export async function changeAlertRecipient(
  db: Database,
  ref: RecipientRef,
  change: AlertRecipientChange,
): Promise<boolean> {
  const rows = await db
    .update(alertRecipients)
    .set(change)
    .where(isRecipient(ref))
    .returning({ id: alertRecipients.id });
  return rows.length > 0;
}

export async function removeAlertRecipient(db: Database, ref: RecipientRef): Promise<boolean> {
  const rows = await db.delete(alertRecipients).where(isRecipient(ref)).returning({ id: alertRecipients.id });
  return rows.length > 0;
}

export async function setAlertRule(
  db: Database,
  change: AlertSetting & { readonly clientId: string; readonly rule: AlertRule },
): Promise<void> {
  const { enabled, threshold } = change;
  await db
    .insert(alertRules)
    .values(change)
    .onConflictDoUpdate({ target: [alertRules.clientId, alertRules.rule], set: { enabled, threshold } });
}

const MINUTE_CHARS = 16;

export async function queueTestMessage(
  db: Database,
  ref: RecipientRef,
  test: { readonly message: TeamMessage; readonly now: Date },
): Promise<"queued" | "sent_just_now" | "not_found"> {
  const [recipient] = await db.select({ id: alertRecipients.id }).from(alertRecipients).where(isRecipient(ref));
  if (recipient === undefined) return "not_found";
  const queued = await db
    .insert(teamMessages)
    .values({
      clientId: ref.clientId,
      recipientId: ref.id,
      kind: "test",
      ref: test.now.toISOString().slice(0, MINUTE_CHARS),
      message: test.message,
    })
    .onConflictDoNothing({ target: [teamMessages.recipientId, teamMessages.kind, teamMessages.ref] })
    .returning({ id: teamMessages.id });
  return queued.length > 0 ? "queued" : "sent_just_now";
}

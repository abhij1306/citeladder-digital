import { dailySummary, localDate, type Logger, type TeamMessage, type TeamMessageState } from "@citeladder/core";
import {
  activeClientById,
  claimMessages,
  closeUnfinishedMessages,
  queueDailySummary,
  raiseAlerts,
  recordSend,
  summaryFacts,
  type AlertClient,
  type ClaimedMessage,
  type Database,
  type SendOutcome,
} from "@citeladder/db";
import { NO_SENDERS, type TeamSenders } from "./senders.ts";

export type TeamDeps = { readonly senders: TeamSenders; readonly consoleUrl: string };
export const NO_TEAM: TeamDeps = { senders: NO_SENDERS, consoleUrl: "http://localhost:3000" };

type AlertDeps = {
  readonly db: Database;
  readonly team: TeamDeps;
  readonly logger: Logger;
  readonly now: () => Date;
};

export type DeliveryCounts = { readonly sent: number; readonly failed: number; readonly waiting: number };

const NOT_SET_UP = {
  email: "Email is not set up on this server.",
  whatsapp: "WhatsApp alerts are not set up on this server.",
} as const;

function linkTo(team: TeamDeps, clientId: string, message: TeamMessage): string {
  const path = message.path === "/" ? "" : message.path;
  return `${team.consoleUrl}/c/${clientId}${path}`;
}

async function sendOne(deps: AlertDeps, clientId: string, claimed: ClaimedMessage): Promise<TeamMessageState> {
  const sender = deps.team.senders[claimed.channel];
  const outcome: SendOutcome =
    sender === null
      ? { kind: "refused", reason: NOT_SET_UP[claimed.channel] }
      : await sender({ ...claimed, url: linkTo(deps.team, clientId, claimed.message) });
  const state = await recordSend(deps.db, { clientId, claimed, outcome, now: deps.now() });
  if (outcome.kind !== "sent") {
    deps.logger.warn("team message not sent", { clientId, messageId: claimed.id, outcome: outcome.kind });
  }
  return state;
}

export async function sendTeamMessages(deps: AlertDeps, clientId: string): Promise<DeliveryCounts> {
  const closed = await closeUnfinishedMessages(deps.db, clientId, deps.now());
  const claimed = await claimMessages(deps.db, clientId, deps.now());
  const states = await Promise.all(claimed.map((message) => sendOne(deps, clientId, message)));
  const count = (state: TeamMessageState) => states.filter((ended) => ended === state).length;
  return { sent: count("sent"), failed: closed + count("failed"), waiting: count("queued") };
}

async function alertClient(db: Database, clientId: string): Promise<AlertClient | null> {
  const client = await activeClientById(db, clientId);
  if (client === undefined) return null;
  return {
    id: client.id,
    name: client.name,
    timeZone: client.timezone,
    sellsOnline: client.businessModel === "ecommerce",
  };
}

export async function evaluateClientAlerts(deps: AlertDeps, clientId: string) {
  const client = await alertClient(deps.db, clientId);
  if (client === null) return { raised: 0, queued: 0 };
  const now = deps.now();
  const round = await raiseAlerts(deps.db, client, { today: localDate(now, client.timeZone), now });
  return { ...round, ...(await sendTeamMessages(deps, clientId)) };
}

export async function sendDailySummary(deps: AlertDeps, clientId: string) {
  const client = await alertClient(deps.db, clientId);
  if (client === null) return { queued: 0 };
  const now = deps.now();
  const at = { today: localDate(now, client.timeZone), now };
  const message = dailySummary(client.name, await summaryFacts(deps.db, client, at));
  const queued = await queueDailySummary(deps.db, { clientId, message, at });
  return { queued, ...(await sendTeamMessages(deps, clientId)) };
}

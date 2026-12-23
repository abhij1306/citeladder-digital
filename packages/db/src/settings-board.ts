import { LIMITS, type ActionStatus, type CheckKey, type ConnectionKind, type RunStatus } from "@citeladder/core";
import { and, asc, desc, eq, gte, inArray, isNull, sql } from "drizzle-orm";
import type { Database } from "./connection.ts";
import { actions, agentRuns, checks, connections } from "./schema.ts";

export const ACCEPTED_ACTION_STATUSES = [
  "approved",
  "executing",
  "measuring",
  "verified",
  "no_effect",
  "failed",
] as const satisfies readonly ActionStatus[];

export type ConnectionRow = {
  readonly id: string;
  readonly kind: ConnectionKind;
  readonly externalRef: string;
  readonly method: string;
  readonly state: (typeof connections.$inferSelect)["state"];
  readonly lastSyncAt: Date | null;
  readonly lastError: string | null;
};

export type ConnectionList = { readonly rows: readonly ConnectionRow[]; readonly truncated: boolean };

export async function clientConnections(db: Database, clientId: string): Promise<ConnectionList> {
  const rows = await db
    .select({
      id: connections.id,
      kind: connections.kind,
      externalRef: connections.externalRef,
      method: connections.method,
      state: connections.state,
      lastSyncAt: connections.lastSyncAt,
      lastError: connections.lastError,
    })
    .from(connections)
    .where(eq(connections.clientId, clientId))
    .orderBy(asc(connections.kind), asc(connections.externalRef))
    .limit(LIMITS.connectionRows + 1);
  return { rows: rows.slice(0, LIMITS.connectionRows), truncated: rows.length > LIMITS.connectionRows };
}

export type NewConnection = {
  readonly clientId: string;
  readonly kind: ConnectionKind;
  readonly externalRef: string;
  readonly method: string;
  readonly scopes: readonly string[];
};

export async function addConnection(db: Database, input: NewConnection): Promise<"created" | "exists"> {
  const inserted = await db
    .insert(connections)
    .values({ ...input, scopes: [...input.scopes], state: "off" })
    .onConflictDoNothing({ target: [connections.clientId, connections.kind, connections.externalRef] })
    .returning({ id: connections.id });
  return inserted.length > 0 ? "created" : "exists";
}

export type LastRun = { readonly startedAt: Date; readonly status: RunStatus };

export type AgentRow = {
  readonly checkKey: CheckKey;
  readonly enabled: boolean;
  readonly scheduleCron: string;
  readonly lastRun: LastRun | null;
  readonly actions: number;
  readonly accepted: number;
  readonly costUsdMicros: number;
};

export type AgentBoard = { readonly agents: readonly AgentRow[]; readonly todayCostUsdMicros: number };

export async function agentBoard(
  db: Database,
  query: { readonly clientId: string; readonly since: Date; readonly todayFrom: Date },
): Promise<AgentBoard> {
  const accepted = inArray(actions.status, ACCEPTED_ACTION_STATUSES);
  const [settings, latest, raised, costs, today] = await Promise.all([
    db
      .select({ checkKey: checks.checkKey, enabled: checks.enabled, scheduleCron: checks.scheduleCron })
      .from(checks)
      .where(eq(checks.clientId, query.clientId)),
    db
      .selectDistinctOn([agentRuns.checkKey], {
        checkKey: agentRuns.checkKey,
        startedAt: agentRuns.startedAt,
        status: agentRuns.status,
      })
      .from(agentRuns)
      .where(eq(agentRuns.clientId, query.clientId))
      .orderBy(agentRuns.checkKey, desc(agentRuns.startedAt)),
    db
      .select({
        checkKey: actions.checkKey,
        actions: sql<string>`count(*)`,
        accepted: sql<string>`count(*) filter (where ${accepted})`,
      })
      .from(actions)
      .where(and(eq(actions.clientId, query.clientId), isNull(actions.skillRunId), gte(actions.createdAt, query.since)))
      .groupBy(actions.checkKey),
    db
      .select({ checkKey: agentRuns.checkKey, cost: sql<string>`sum(${agentRuns.costUsdMicros})` })
      .from(agentRuns)
      .where(and(eq(agentRuns.clientId, query.clientId), gte(agentRuns.startedAt, query.since)))
      .groupBy(agentRuns.checkKey),
    db
      .select({ cost: sql<string>`coalesce(sum(${agentRuns.costUsdMicros}), 0)` })
      .from(agentRuns)
      .where(and(eq(agentRuns.clientId, query.clientId), gte(agentRuns.startedAt, query.todayFrom))),
  ]);
  const lastOf = new Map(latest.map((run) => [run.checkKey, { startedAt: run.startedAt, status: run.status }]));
  const raisedOf = new Map(raised.map((row) => [row.checkKey, row]));
  const costOf = new Map(costs.map((row) => [row.checkKey, Number(row.cost)]));
  const spent = (checkKey: CheckKey) => {
    const cost = costOf.get(checkKey);
    return cost === undefined ? 0 : cost;
  };
  return {
    agents: settings.map((check) => {
      const counts = raisedOf.get(check.checkKey);
      return {
        ...check,
        lastRun: lastOf.get(check.checkKey) ?? null,
        actions: counts === undefined ? 0 : Number(counts.actions),
        accepted: counts === undefined ? 0 : Number(counts.accepted),
        costUsdMicros: spent(check.checkKey),
      };
    }),
    todayCostUsdMicros: Number(today[0]?.cost),
  };
}

export async function setCheckEnabled(
  db: Database,
  input: { readonly clientId: string; readonly checkKey: CheckKey; readonly enabled: boolean },
): Promise<boolean> {
  const updated = await db
    .update(checks)
    .set({ enabled: input.enabled })
    .where(and(eq(checks.clientId, input.clientId), eq(checks.checkKey, input.checkKey)))
    .returning({ id: checks.id });
  return updated.length > 0;
}

export async function enabledChecks(db: Database, clientId: string): Promise<CheckKey[]> {
  const rows = await db
    .select({ checkKey: checks.checkKey })
    .from(checks)
    .where(and(eq(checks.clientId, clientId), eq(checks.enabled, true)));
  return rows.map((row) => row.checkKey);
}

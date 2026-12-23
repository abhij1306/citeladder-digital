import {
  LIMITS,
  monthDays,
  OPEN_ACTION_STATUSES,
  OPEN_PLAN_STATUSES,
  reportSnapshotSchema,
  type ReportSnapshot,
} from "@citeladder/core";
import { and, asc, desc, eq, gte, inArray, lte, or, sql } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "./connection.ts";
import { viewCall, type InsightQuery } from "./insights.ts";
import { actionEvents, actions, auditLog, clientReports, planItems, users } from "./schema.ts";

const COMING_ACTION_STATUSES = OPEN_ACTION_STATUSES.filter((status) => status !== "measuring");

export type ReportRow = {
  readonly month: string;
  readonly takenOn: string;
  readonly updatedAt: Date;
  readonly changedBy: string;
};

export type ClientReport = ReportRow & {
  readonly summary: string;
  readonly hidden: readonly string[];
  readonly snapshot: ReportSnapshot;
};

type ReportKey = { readonly clientId: string; readonly month: string };
type ReportActor = { readonly id: string; readonly email: string };

const keyOf = (key: ReportKey) =>
  and(eq(clientReports.clientId, key.clientId), eq(clientReports.month, `${key.month}-01`));

export async function clientReportRows(db: Database, clientId: string): Promise<ReportRow[]> {
  return db
    .select({
      month: sql<string>`to_char(${clientReports.month}, 'YYYY-MM')`,
      takenOn: sql<string>`${clientReports.snapshot}->>'takenOn'`,
      updatedAt: clientReports.updatedAt,
      changedBy: users.name,
    })
    .from(clientReports)
    .innerJoin(users, eq(users.id, clientReports.changedBy))
    .where(eq(clientReports.clientId, clientId))
    .orderBy(desc(clientReports.month))
    .limit(LIMITS.adminListRows);
}

export async function clientReport(db: Database, key: ReportKey): Promise<ClientReport | null> {
  const [row] = await db
    .select({
      summary: clientReports.summary,
      hidden: clientReports.hidden,
      snapshot: clientReports.snapshot,
      updatedAt: clientReports.updatedAt,
      changedBy: users.name,
    })
    .from(clientReports)
    .innerJoin(users, eq(users.id, clientReports.changedBy))
    .where(keyOf(key));
  if (row === undefined) return null;
  const snapshot = reportSnapshotSchema.parse(row.snapshot);
  return { ...row, snapshot, month: key.month, takenOn: snapshot.takenOn };
}

function auditEntry(key: ReportKey, actor: ReportActor, verb: string) {
  return {
    actor: actor.email,
    verb: `client_report.${verb}`,
    target: `client:${key.clientId}`,
    payload: { month: key.month },
  };
}

export async function createClientReport(
  db: Database,
  input: ReportKey & {
    readonly actor: ReportActor;
    readonly summary: string;
    readonly snapshot: ReportSnapshot;
  },
): Promise<"created" | "exists"> {
  const { clientId, month, actor, summary, snapshot } = input;
  return db.transaction(async (tx) => {
    const added = await tx
      .insert(clientReports)
      .values({ clientId, month: `${month}-01`, summary, snapshot, changedBy: actor.id })
      .onConflictDoNothing()
      .returning({ month: clientReports.month });
    if (added.length === 0) return "exists";
    await tx.insert(auditLog).values(auditEntry(input, actor, "create"));
    return "created";
  });
}

export type ReportEdit =
  | { readonly kind: "save"; readonly summary: string; readonly hidden: readonly string[] }
  | {
      readonly kind: "refresh";
      readonly snapshot: ReportSnapshot;
      readonly summary: string;
      readonly seenSummary: string;
    }
  | { readonly kind: "remove" };

function valuesOf(edit: Exclude<ReportEdit, { kind: "remove" }>) {
  return edit.kind === "save"
    ? { summary: edit.summary, hidden: [...edit.hidden] }
    : { snapshot: edit.snapshot, summary: edit.summary };
}

export async function changeClientReport(
  db: Database,
  input: ReportKey & { readonly actor: ReportActor; readonly edit: ReportEdit },
): Promise<"saved" | "unknown" | "changed"> {
  const { actor, edit } = input;
  const target =
    edit.kind === "refresh" ? and(keyOf(input), eq(clientReports.summary, edit.seenSummary)) : keyOf(input);
  return db.transaction(async (tx) => {
    const changed =
      edit.kind === "remove"
        ? await tx.delete(clientReports).where(keyOf(input)).returning({ month: clientReports.month })
        : await tx
            .update(clientReports)
            .set({ ...valuesOf(edit), changedBy: actor.id, updatedAt: sql`now()` })
            .where(target)
            .returning({ month: clientReports.month });
    if (changed.length === 0) return (await tx.$count(clientReports, keyOf(input))) > 0 ? "changed" : "unknown";
    await tx.insert(auditLog).values(auditEntry(input, actor, edit.kind));
    return "saved";
  });
}

export type FinishedWork = {
  readonly id: string;
  readonly title: string;
  readonly on: string;
  readonly result:
    | { readonly kind: "written"; readonly text: string | null }
    | { readonly kind: "measured"; readonly payload: unknown };
};

type WorkQuery = { readonly clientId: string; readonly timeZone: string; readonly month: string };

async function finishedActions(db: Database, query: WorkQuery): Promise<FinishedWork[]> {
  const { from, to } = monthDays(query.month);
  const day = sql<string>`(min(${actionEvents.at}) at time zone ${query.timeZone})::date`;
  const measured = sql<unknown>`(select e.payload from ${actionEvents} e
    where e.client_id = ${actions.clientId} and e.action_id = ${actions.id} and e.type = 'measured'
    order by e.at desc limit 1)`;
  const rows = await db
    .select({ id: actions.id, title: actions.title, on: sql<string>`${day}::text`, payload: measured })
    .from(actions)
    .innerJoin(
      actionEvents,
      and(
        eq(actionEvents.clientId, actions.clientId),
        eq(actionEvents.actionId, actions.id),
        eq(actionEvents.type, "executed"),
      ),
    )
    .where(eq(actions.clientId, query.clientId))
    .groupBy(actions.clientId, actions.id, actions.title)
    .having(sql`${day} between ${from}::date and ${to}::date`)
    .orderBy(asc(day))
    .limit(LIMITS.reportItems);
  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    on: row.on,
    result: { kind: "measured", payload: row.payload },
  }));
}

async function finishedPlanWork(db: Database, query: WorkQuery): Promise<FinishedWork[]> {
  const { from, to } = monthDays(query.month);
  const finishedOn = sql<string>`coalesce(${planItems.doneOn}, ${planItems.dueOn})`;
  const rows = await db
    .select({
      id: planItems.id,
      title: planItems.title,
      on: sql<string>`${finishedOn}::text`,
      outcome: planItems.outcome,
    })
    .from(planItems)
    .where(
      and(
        eq(planItems.clientId, query.clientId),
        eq(planItems.status, "done"),
        gte(finishedOn, from),
        lte(finishedOn, to),
      ),
    )
    .orderBy(asc(finishedOn))
    .limit(LIMITS.reportItems);
  return rows.map((row) => ({
    id: row.id,
    title: row.title ?? "",
    on: row.on,
    result: { kind: "written", text: row.outcome },
  }));
}

export async function finishedWork(db: Database, query: WorkQuery): Promise<FinishedWork[]> {
  const [fromActions, fromPlan] = await Promise.all([finishedActions(db, query), finishedPlanWork(db, query)]);
  return [...fromActions, ...fromPlan]
    .sort((left, right) => left.on.localeCompare(right.on))
    .slice(0, LIMITS.reportItems);
}

export type PlannedWork = { readonly id: string; readonly title: string; readonly on: string };

export async function plannedWork(db: Database, clientId: string): Promise<PlannedWork[]> {
  return db
    .select({
      id: planItems.id,
      title: sql<string>`coalesce(${actions.title}, ${planItems.title})`,
      on: planItems.dueOn,
    })
    .from(planItems)
    .leftJoin(actions, and(eq(actions.clientId, planItems.clientId), eq(actions.id, planItems.actionId)))
    .where(
      and(
        eq(planItems.clientId, clientId),
        or(inArray(planItems.status, [...OPEN_PLAN_STATUSES]), inArray(actions.status, COMING_ACTION_STATUSES)),
      ),
    )
    .orderBy(asc(planItems.dueOn), asc(planItems.createdAt))
    .limit(LIMITS.reportItems);
}

const int = z.coerce.number().int();
const orderCountsSchema = z
  .object({ orders: int, matched_orders: int, revenue_paise: int, matched_revenue_paise: int })
  .transform((row) => ({
    all: row.orders,
    matched: row.matched_orders,
    revenuePaise: row.revenue_paise,
    matchedRevenuePaise: row.matched_revenue_paise,
  }));
export type OrderCounts = z.output<typeof orderCountsSchema>;

export async function orderCounts(db: Database, query: InsightQuery): Promise<OrderCounts> {
  const [row] = await db.execute(sql`select * from ${viewCall(query, "v_home_kpis", query.period)}`);
  return orderCountsSchema.parse(row);
}

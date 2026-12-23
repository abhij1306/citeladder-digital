import {
  LIMITS,
  OPEN_ACTION_STATUSES,
  OPEN_PLAN_STATUSES,
  type ActionStatus,
  type GoalMetric,
  type NewPlanItem,
  type PlanChange,
  type PlanStatus,
} from "@citeladder/core";
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import type { Database } from "./connection.ts";
import { pgErrorCode } from "./errors.ts";
import { actionEvents, actions, auditLog, planItems } from "./schema.ts";

const FOREIGN_KEY_VIOLATION = "23503";

export type PlanSource =
  | {
      readonly kind: "action";
      readonly actionId: string;
      readonly status: ActionStatus;
      readonly measured: unknown;
    }
  | {
      readonly kind: "work";
      readonly status: PlanStatus;
      readonly outcome: string | null;
      readonly doneOn: string | null;
    };

export type PlanItem = {
  readonly id: string;
  readonly title: string;
  readonly why: string | null;
  readonly metric: GoalMetric | null;
  readonly dueOn: string;
  readonly source: PlanSource;
};

type PlanActor = { readonly id: string; readonly email: string };
export type PlanOutcome = "saved" | "exists" | "unknown";

function sourceOf(row: {
  readonly actionId: string | null;
  readonly actionStatus: ActionStatus | null;
  readonly status: PlanStatus | null;
  readonly outcome: string | null;
  readonly doneOn: string | null;
  readonly measured: unknown;
}): PlanSource {
  if (row.actionId !== null && row.actionStatus !== null) {
    return { kind: "action", actionId: row.actionId, status: row.actionStatus, measured: row.measured };
  }
  return { kind: "work", status: row.status ?? "planned", outcome: row.outcome, doneOn: row.doneOn };
}

export async function planItemsFrom(
  db: Database,
  query: { readonly clientId: string; readonly from: string },
): Promise<PlanItem[]> {
  const measured = sql<unknown>`(select e.payload from ${actionEvents} e
    where e.client_id = ${planItems.clientId} and e.action_id = ${planItems.actionId} and e.type = 'measured'
    order by e.at desc limit 1)`;
  const rows = await db
    .select({
      id: planItems.id,
      actionId: planItems.actionId,
      title: sql<string>`coalesce(${actions.title}, ${planItems.title})`,
      actionStatus: actions.status,
      status: planItems.status,
      outcome: planItems.outcome,
      doneOn: planItems.doneOn,
      measured,
      why: planItems.why,
      metric: planItems.metric,
      dueOn: planItems.dueOn,
    })
    .from(planItems)
    .leftJoin(actions, and(eq(actions.clientId, planItems.clientId), eq(actions.id, planItems.actionId)))
    .where(
      and(
        eq(planItems.clientId, query.clientId),
        or(
          gte(planItems.dueOn, query.from),
          inArray(planItems.status, [...OPEN_PLAN_STATUSES]),
          inArray(actions.status, [...OPEN_ACTION_STATUSES]),
        ),
      ),
    )
    .orderBy(asc(planItems.dueOn), asc(planItems.createdAt))
    .limit(LIMITS.planRows);
  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    why: row.why,
    metric: row.metric,
    dueOn: row.dueOn,
    source: sourceOf(row),
  }));
}

export type PlannableAction = { readonly id: string; readonly title: string };

export async function actionsNotPlanned(db: Database, clientId: string): Promise<PlannableAction[]> {
  return db
    .select({ id: actions.id, title: actions.title })
    .from(actions)
    .leftJoin(planItems, and(eq(planItems.clientId, actions.clientId), eq(planItems.actionId, actions.id)))
    .where(
      and(eq(actions.clientId, clientId), inArray(actions.status, [...OPEN_ACTION_STATUSES]), isNull(planItems.id)),
    )
    .orderBy(sql`${actions.estImpactPaiseMonth} desc nulls last`, desc(actions.createdAt))
    .limit(LIMITS.planRows);
}

function auditEntry(input: { clientId: string; actor: PlanActor; verb: string; payload: Record<string, unknown> }) {
  return {
    actor: input.actor.email,
    verb: `plan.${input.verb}`,
    target: `client:${input.clientId}`,
    payload: input.payload,
  };
}

function detailsOf(item: Exclude<PlanChange, { kind: "remove" }> | NewPlanItem) {
  const shared = { why: item.why, metric: item.metric, dueOn: item.dueOn };
  if (item.kind === "action") return shared;
  const { title, status, outcome, doneOn } = item;
  return { ...shared, title, status, outcome, doneOn: status === "done" ? doneOn : null };
}

export async function addPlanItem(
  db: Database,
  input: { readonly clientId: string; readonly actor: PlanActor; readonly item: NewPlanItem },
): Promise<PlanOutcome> {
  const { clientId, actor, item } = input;
  try {
    return await db.transaction(async (tx) => {
      const [added] = await tx
        .insert(planItems)
        .values({
          clientId,
          createdBy: actor.id,
          actionId: item.kind === "action" ? item.actionId : null,
          ...detailsOf(item),
        })
        .onConflictDoNothing({ target: [planItems.clientId, planItems.actionId] })
        .returning({ id: planItems.id });
      if (added === undefined) return "exists";
      await tx.insert(auditLog).values(auditEntry({ clientId, actor, verb: "add", payload: { id: added.id } }));
      return "saved";
    });
  } catch (error) {
    if (pgErrorCode(error) === FOREIGN_KEY_VIOLATION) return "unknown";
    throw error;
  }
}

export async function changePlanItem(
  db: Database,
  input: {
    readonly clientId: string;
    readonly actor: PlanActor;
    readonly itemId: string;
    readonly change: PlanChange;
  },
): Promise<PlanOutcome> {
  const { clientId, actor, itemId, change } = input;
  const mine = and(eq(planItems.clientId, clientId), eq(planItems.id, itemId));
  return db.transaction(async (tx) => {
    const changed =
      change.kind === "remove"
        ? await tx.delete(planItems).where(mine).returning({ id: planItems.id })
        : await tx
            .update(planItems)
            .set({ ...detailsOf(change), updatedAt: sql`now()` })
            .where(and(mine, change.kind === "action" ? isNotNull(planItems.actionId) : isNull(planItems.actionId)))
            .returning({ id: planItems.id });
    if (changed.length === 0) return "unknown";
    const verb = change.kind === "remove" ? "remove" : "change";
    await tx.insert(auditLog).values(auditEntry({ clientId, actor, verb, payload: { id: itemId } }));
    return "saved";
  });
}

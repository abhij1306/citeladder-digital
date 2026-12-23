import { addPlanItem, schema, type Database } from "@citeladder/db";
import type { NewPlanItem } from "@citeladder/core";
import { and, asc, eq, inArray } from "drizzle-orm";

const REVENUE_TRUTH = "revenue_truth:budget_shift:meta:120000001001>google:5000001001";

const WORK: readonly NewPlanItem[] = [
  {
    kind: "work",
    title: "Winter blanket sale on email and WhatsApp",
    why: "Past blanket buyers order again in November.",
    metric: "attributed_revenue",
    dueOn: "2026-11-22",
    status: "done",
    outcome: "Sent on 14 Nov to past buyers who opted in.",
    doneOn: "2026-11-14",
  },
  {
    kind: "work",
    title: "Shoot new bed cover photos for Meta ads",
    why: "The current ads have run since summer.",
    metric: "cost_per_order",
    dueOn: "2027-01-15",
    status: "in_progress",
    outcome: null,
    doneOn: null,
  },
];

export async function seedDemoPlan(db: Database, clientId: string): Promise<number> {
  const existing = await db.$count(schema.planItems, eq(schema.planItems.clientId, clientId));
  const [admin] = await db
    .select({ id: schema.users.id, email: schema.users.email })
    .from(schema.users)
    .where(eq(schema.users.role, "admin"))
    .orderBy(asc(schema.users.createdAt))
    .limit(1);
  if (existing > 0 || admin === undefined) return 0;
  const actions = await db
    .select({ id: schema.actions.id })
    .from(schema.actions)
    .where(and(eq(schema.actions.clientId, clientId), inArray(schema.actions.fingerprint, [REVENUE_TRUTH])));
  const linked = actions.map((action): NewPlanItem => ({
    kind: "action",
    actionId: action.id,
    why: "Shopping ads bring orders at a lower cost.",
    metric: "cost_per_order",
    dueOn: "2026-12-31",
  }));
  const items = [...linked, ...WORK];
  await Promise.all(items.map((item) => addPlanItem(db, { clientId, actor: admin, item })));
  return items.length;
}

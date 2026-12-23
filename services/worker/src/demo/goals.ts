import type { GoalMetric } from "@citeladder/core";
import { schema, type Database } from "@citeladder/db";
import { asc, eq } from "drizzle-orm";

type Targets = Readonly<Partial<Record<GoalMetric, number>>>;

type MonthlyTargets = Readonly<Record<string, Targets>>;

export const DEMO_GOALS: MonthlyTargets = {
  "2026-09": { attributed_revenue: 40_000_000, spend: 9_500_000, cost_per_order: 60_000 },
  "2026-10": { store_revenue: 80_000_000, attributed_revenue: 40_000_000, spend: 10_000_000, cost_per_order: 60_000 },
  "2026-11": { store_revenue: 100_000_000, attributed_revenue: 45_000_000, spend: 12_000_000, cost_per_order: 65_000 },
  "2026-12": { store_revenue: 110_000_000, attributed_revenue: 52_000_000, spend: 13_500_000, cost_per_order: 60_000 },
};

export const DEMO_LEAD_GOALS: MonthlyTargets = {
  "2026-10": { leads: 110, qualified_leads: 45, customers: 14, spend: 15_000_000, cost_per_lead: 170_000 },
  "2026-11": { leads: 120, qualified_leads: 48, customers: 16, spend: 15_000_000, cost_per_lead: 155_000 },
  "2026-12": { leads: 130, qualified_leads: 50, customers: 18, spend: 16_000_000, cost_per_lead: 150_000 },
};

const entries = (targets: Targets) => Object.entries(targets) as [GoalMetric, number][];

export async function seedDemoGoals(
  db: Database,
  { clientId, goals }: { readonly clientId: string; readonly goals: MonthlyTargets },
): Promise<number> {
  const [admin] = await db
    .select({ id: schema.users.id })
    .from(schema.users)
    .where(eq(schema.users.role, "admin"))
    .orderBy(asc(schema.users.createdAt))
    .limit(1);
  if (admin === undefined) return 0;
  const rows = Object.entries(goals).flatMap(([month, targets]) =>
    entries(targets).map(([metric, value]) => ({ clientId, month: `${month}-01`, metric, value, setBy: admin.id })),
  );
  await db.insert(schema.goals).values(rows).onConflictDoNothing();
  return rows.length;
}

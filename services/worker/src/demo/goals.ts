import type { GoalMetric } from "@citeladder/core";
import { schema, type Database } from "@citeladder/db";
import { asc, eq } from "drizzle-orm";

type Targets = Readonly<Partial<Record<GoalMetric, number>>>;

export const DEMO_GOALS: Readonly<Record<string, Targets>> = {
  "2026-09": { attributed_revenue: 40_000_000, spend: 9_500_000, cost_per_order: 60_000 },
  "2026-10": { store_revenue: 80_000_000, attributed_revenue: 40_000_000, spend: 10_000_000, cost_per_order: 60_000 },
  "2026-11": { store_revenue: 100_000_000, attributed_revenue: 45_000_000, spend: 12_000_000, cost_per_order: 65_000 },
  "2026-12": { store_revenue: 110_000_000, attributed_revenue: 52_000_000, spend: 13_500_000, cost_per_order: 60_000 },
};

const entries = (targets: Targets) => Object.entries(targets) as [GoalMetric, number][];

export async function seedDemoGoals(db: Database, clientId: string): Promise<number> {
  const [admin] = await db
    .select({ id: schema.users.id })
    .from(schema.users)
    .where(eq(schema.users.role, "admin"))
    .orderBy(asc(schema.users.createdAt))
    .limit(1);
  if (admin === undefined) return 0;
  const rows = Object.entries(DEMO_GOALS).flatMap(([month, targets]) =>
    entries(targets).map(([metric, value]) => ({ clientId, month: `${month}-01`, metric, value, setBy: admin.id })),
  );
  await db.insert(schema.goals).values(rows).onConflictDoNothing();
  return rows.length;
}

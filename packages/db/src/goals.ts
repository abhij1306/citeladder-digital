import {
  addDays,
  addMonths,
  GOAL_METRICS,
  LIMITS,
  localDateSchema,
  monthDays,
  type GoalChange,
  type GoalReadings,
  type GoalValues,
  type SourceDays,
} from "@citeladder/core";
import { and, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "./connection.ts";
import { cleanObject } from "./insights.ts";
import { auditLog, goals } from "./schema.ts";

type GoalClient = { readonly clientId: string; readonly timeZone: string };
export type GoalMonth = { readonly month: string; readonly targets: GoalValues; readonly readings: GoalReadings };

const int = z.coerce.number().int();
const readingSchema = z
  .object({
    revenue_paise: int,
    matched_orders: int,
    matched_revenue_paise: int,
    spend_paise: int.nullable(),
  })
  .transform((row): GoalReadings => ({
    store_revenue: row.revenue_paise,
    attributed_revenue: row.matched_revenue_paise,
    spend: row.spend_paise,
    cost_per_order:
      row.spend_paise === null || row.matched_orders === 0 ? null : Math.round(row.spend_paise / row.matched_orders),
  }));

export async function goalReadings(
  db: Database,
  query: GoalClient & { readonly from: string; readonly to: string },
): Promise<GoalReadings> {
  const kpis = cleanObject(query.clientId, "v_home_kpis");
  const rows = await db.execute(
    sql`select * from ${kpis}(${query.from}::date, ${addDays(query.to, 1)}::date, ${query.timeZone})`,
  );
  return readingSchema.parse(rows[0]);
}

const daysSchema = z.object({ orders: localDateSchema.nullable(), ads: localDateSchema.nullable() });

export async function newestSourceDays(db: Database, query: GoalClient): Promise<SourceDays> {
  const orders = cleanObject(query.clientId, "orders");
  const ads = cleanObject(query.clientId, "ad_daily");
  const rows = await db.execute(sql`
    select
      (select (max(created_at) at time zone ${query.timeZone})::date::text from ${orders} where channel = 'shopify')
        as orders,
      (select max(date)::text from ${ads} where platform in ('meta', 'google')) as ads`);
  return daysSchema.parse(rows[0]);
}

export async function goalTargets(
  db: Database,
  query: { readonly clientId: string; readonly from: string; readonly to: string },
): Promise<ReadonlyMap<string, GoalValues>> {
  const rows = await db
    .select({ month: goals.month, metric: goals.metric, value: goals.value })
    .from(goals)
    .where(
      and(eq(goals.clientId, query.clientId), gte(goals.month, `${query.from}-01`), lte(goals.month, `${query.to}-01`)),
    );
  const months = new Map<string, GoalValues>();
  for (const row of rows) {
    const month = row.month.slice(0, 7);
    months.set(month, { ...months.get(month), [row.metric]: row.value });
  }
  return months;
}

export async function goalHistory(
  db: Database,
  query: GoalClient & { readonly before: string },
): Promise<readonly GoalMonth[]> {
  const targets = await goalTargets(db, {
    clientId: query.clientId,
    from: addMonths(query.before, -LIMITS.goalHistoryMonths),
    to: addMonths(query.before, -1),
  });
  return Promise.all(
    [...targets]
      .sort(([left], [right]) => right.localeCompare(left))
      .map(async ([month, values]) => {
        const { from, to } = monthDays(month);
        return { month, targets: values, readings: await goalReadings(db, { ...query, from, to }) };
      }),
  );
}

export async function saveGoals(
  db: Database,
  input: {
    readonly clientId: string;
    readonly user: { readonly id: string; readonly email: string };
    readonly change: GoalChange;
  },
): Promise<void> {
  const { clientId, user, change } = input;
  const month = `${change.month}-01`;
  const given = GOAL_METRICS.flatMap((metric) => {
    const value = change.targets[metric];
    return value === undefined ? [] : [{ metric, value }];
  });
  const removed = given.filter((goal) => goal.value === null).map((goal) => goal.metric);
  const rows = given.flatMap(({ metric, value }) =>
    value === null ? [] : [{ clientId, month, metric, value, setBy: user.id }],
  );
  await db.transaction(async (tx) => {
    if (removed.length > 0) {
      await tx
        .delete(goals)
        .where(and(eq(goals.clientId, clientId), eq(goals.month, month), inArray(goals.metric, removed)));
    }
    if (rows.length > 0) {
      await tx
        .insert(goals)
        .values(rows)
        .onConflictDoUpdate({
          target: [goals.clientId, goals.month, goals.metric],
          set: { value: sql`excluded.value`, setBy: sql`excluded.set_by`, updatedAt: sql`now()` },
        });
    }
    await tx.insert(auditLog).values({
      actor: user.email,
      verb: "goals.set",
      target: `client:${clientId}`,
      payload: { month: change.month, targets: change.targets },
    });
  });
}

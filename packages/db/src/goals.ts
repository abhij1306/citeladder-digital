import {
  addDays,
  GOAL_METRICS,
  localDateSchema,
  monthCoverage,
  type GoalChange,
  type GoalMetric,
  type GoalReadings,
  type GoalValues,
  type MonthCoverage,
  type SourceSpans,
} from "@citeladder/core";
import { and, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "./connection.ts";
import { cleanObject } from "./insights.ts";
import { leadKpis } from "./lead-insights.ts";
import { auditLog, goals } from "./schema.ts";

type GoalClient = { readonly clientId: string; readonly timeZone: string };

const int = z.coerce.number().int();
const readingSchema = z
  .object({
    revenue_paise: int,
    matched_orders: int,
    matched_revenue_paise: int,
    spend_paise: int.nullable(),
  })
  .transform((row) => ({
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
  const [rows, leads] = await Promise.all([
    db.execute(sql`select * from ${kpis}(${query.from}::date, ${addDays(query.to, 1)}::date, ${query.timeZone})`),
    leadKpis(db, { ...query, period: { from: query.from, to: query.to } }),
  ]);
  return {
    ...readingSchema.parse(rows[0]),
    leads: leads.leads,
    qualified_leads: leads.qualified,
    customers: leads.customers,
    cost_per_lead: leads.costPerLeadPaise,
    cost_per_qualified_lead: leads.costPerQualifiedLeadPaise,
  };
}

const spanSchema = z
  .object({ first: localDateSchema.nullable(), last: localDateSchema.nullable() })
  .transform(({ first, last }) => (first === null || last === null ? null : { first, last }));

export async function sourceSpans(db: Database, query: GoalClient): Promise<SourceSpans> {
  const orders = cleanObject(query.clientId, "orders");
  const ads = cleanObject(query.clientId, "ad_daily");
  const messages = cleanObject(query.clientId, "messaging_daily");
  const leads = cleanObject(query.clientId, "leads");
  const [orderRows, leadRows, adRows] = await Promise.all([
    db.execute(sql`
      select (min(created_at) at time zone ${query.timeZone})::date::text as first,
        (max(created_at) at time zone ${query.timeZone})::date::text as last
      from ${orders} where channel = 'shopify'`),
    db.execute(sql`
      select (min(created_at) at time zone ${query.timeZone})::date::text as first,
        (max(created_at) at time zone ${query.timeZone})::date::text as last
      from ${leads}`),
    db.execute(sql`
      select coalesce(a.first, m.first)::text as first, coalesce(a.last, m.last)::text as last
      from (select min(date) as first, max(date) as last from ${ads} where platform in ('meta', 'google')) a,
        (select min(date) as first, max(date) as last from ${messages}) m`),
  ]);
  return {
    orders: spanSchema.parse(orderRows[0]),
    leads: spanSchema.parse(leadRows[0]),
    spend: spanSchema.parse(adRows[0]),
  };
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

export type GoalReading = { readonly actual: number | null; readonly coverage: MonthCoverage };
export type GoalMonth = ReadonlyMap<GoalMetric, GoalReading>;

export async function goalMonth(
  db: Database,
  query: GoalClient & { readonly month: string; readonly today: string; readonly spans: SourceSpans },
): Promise<GoalMonth> {
  const covered = GOAL_METRICS.map((metric) => ({ metric, coverage: monthCoverage({ ...query, metric }) }));
  const ends = new Set(covered.flatMap(({ coverage }) => coverage.through ?? []));
  const byEnd = new Map(
    await Promise.all(
      [...ends].map(async (to) => [to, await goalReadings(db, { ...query, from: `${query.month}-01`, to })] as const),
    ),
  );
  return new Map(
    covered.map(({ metric, coverage }) => [
      metric,
      { coverage, actual: byEnd.get(coverage.through ?? "")?.[metric] ?? null },
    ]),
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

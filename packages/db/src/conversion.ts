import {
  addDays,
  LANDING_DEVICES,
  LANDING_EVENTS,
  LIMITS,
  localDateSchema,
  type ConversionEvent,
  type LandingDevice,
  type LandingEvent,
} from "@citeladder/core";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "./connection.ts";
import { cleanObject, viewCall, type InsightQuery } from "./insights.ts";
import { connections } from "./schema.ts";

const int = z.coerce.number().int().nonnegative();
const countSchema = z.object({ device: z.enum(LANDING_DEVICES), event: z.enum(LANDING_EVENTS), sessions: int });
const coverageSchema = z.object({
  first_day: localDateSchema.nullable(),
  last_day: localDateSchema.nullable(),
  days: int,
});
const eventSchema = z.object({ event: z.enum(LANDING_EVENTS) });
const pageSchema = z.object({ landing_page: z.string(), sessions: int, conversions: int, pages: int });
const ordersSchema = z.object({ orders: int });

export type LandingCount = {
  readonly device: LandingDevice;
  readonly event: LandingEvent;
  readonly sessions: number;
};

export type LandingPageTotal = {
  readonly page: string;
  readonly sessions: number;
  readonly conversions: number;
};

export type ConversionData = {
  readonly connected: boolean;
  readonly seen: ReadonlySet<LandingEvent>;
  readonly coverage: { readonly firstDay: string; readonly lastDay: string; readonly days: number } | null;
  readonly counts: readonly LandingCount[];
  readonly pages: readonly LandingPageTotal[];
  readonly pageCount: number;
  readonly orders: number;
};

export async function conversionData(
  db: Database,
  query: InsightQuery & { readonly goal: ConversionEvent },
): Promise<ConversionData> {
  const events = cleanObject(query.clientId, "landing_page_events_daily");
  const inPeriod = sql`date >= ${query.period.from}::date and date < ${addDays(query.period.to, 1)}::date`;
  const [linked, seen, coverage, counts, pages, orders] = await Promise.all([
    db
      .select({ id: connections.id })
      .from(connections)
      .where(and(eq(connections.clientId, query.clientId), eq(connections.kind, "ga4")))
      .limit(1),
    db.execute(sql`select distinct event from ${events}`),
    db.execute(sql`
      select min(date)::text as first_day, max(date)::text as last_day, count(distinct date) as days
      from ${events} where ${inPeriod} and event = 'session'`),
    db.execute(sql`select device, event, sum(sessions) as sessions from ${events} where ${inPeriod} group by 1, 2`),
    db.execute(sql`
      select landing_page, sum(sessions) filter (where event = 'session') as sessions,
        coalesce(sum(sessions) filter (where event = ${query.goal}), 0) as conversions,
        count(*) over () as pages
      from ${events} where ${inPeriod} and event in ('session', ${query.goal})
      group by landing_page having sum(sessions) filter (where event = 'session') > 0
      order by 2 desc, 1 limit ${LIMITS.landingPagesShown}`),
    db.execute(sql`select count(*) as orders from ${viewCall(query, "period_orders", query.period)}`),
  ]);
  const covered = coverageSchema.parse(coverage[0]);
  const pageRows = pages.map((row) => pageSchema.parse(row));
  return {
    connected: linked.length > 0,
    seen: new Set(seen.map((row) => eventSchema.parse(row).event)),
    coverage:
      covered.first_day === null || covered.last_day === null
        ? null
        : { firstDay: covered.first_day, lastDay: covered.last_day, days: covered.days },
    counts: counts.map((row) => countSchema.parse(row)),
    pages: pageRows.map((row) => ({ page: row.landing_page, sessions: row.sessions, conversions: row.conversions })),
    pageCount: pageRows[0]?.pages ?? 0,
    orders: ordersSchema.parse(orders[0]).orders,
  };
}

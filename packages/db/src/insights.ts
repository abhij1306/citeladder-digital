import { addDays, CHANNELS, LIMITS, PLATFORMS, PRIORITIES, type CheckKey, type PeriodRange } from "@citeladder/core";
import { and, desc, eq, isNotNull, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { cleanSchemaName } from "./clean.ts";
import type { Database } from "./connection.ts";
import { fromAdDraftColumn, fromPageCheckColumn, skillTitleColumn } from "./action-board.ts";
import { actions, agentRuns, connections } from "./schema.ts";

const int = z.coerce.number().int();
const nullableInt = int.nullable();
const nullableFloat = z.coerce.number().nullable();

const kpiSchema = z
  .object({
    orders: int,
    matched_orders: int,
    matched_revenue_paise: int,
    spend_paise: nullableInt,
    return_on_spend: nullableFloat,
    new_contacts: int,
  })
  .transform((row) => ({
    orders: row.orders,
    matchedOrders: row.matched_orders,
    matchedRevenuePaise: row.matched_revenue_paise,
    spendPaise: row.spend_paise,
    returnOnSpend: row.return_on_spend,
    newContacts: row.new_contacts,
  }));
export type HomeKpis = z.output<typeof kpiSchema>;

const channelSchema = z
  .object({
    channel: z.enum(CHANNELS),
    spend_paise: nullableInt,
    reach: nullableInt,
    sent: nullableInt,
    clicks: nullableInt,
    orders: int,
    revenue_paise: int,
    claimed_orders: nullableFloat,
    claimed_revenue_paise: nullableInt,
  })
  .transform((row) => ({
    channel: row.channel,
    spendPaise: row.spend_paise,
    reach: row.reach,
    sent: row.sent,
    clicks: row.clicks,
    orders: row.orders,
    revenuePaise: row.revenue_paise,
    claimedOrders: row.claimed_orders,
    claimedRevenuePaise: row.claimed_revenue_paise,
  }));
export type ChannelSummary = z.output<typeof channelSchema>;

const runningSchema = z
  .object({ platform: z.enum(PLATFORMS), name: z.string(), revenue_paise: nullableInt })
  .transform((row) => ({ platform: row.platform, name: row.name, revenuePaise: row.revenue_paise }));
export type RunningCampaign = z.output<typeof runningSchema>;

const segmentSchema = z
  .object({ segment_id: z.string(), name: z.string(), size: nullableInt })
  .transform((row) => ({ id: row.segment_id, name: row.name, size: row.size }));
export type SegmentSize = z.output<typeof segmentSchema>;

const reviewTotalsSchema = z.object({ open: int, estimated: int, impact_paise: nullableInt });

const truthSchema = z
  .object({
    shopify_orders: int,
    shopify_revenue_paise: int,
    matched_orders: int,
    matched_revenue_paise: int,
    claimed_revenue_paise: nullableInt,
    over_claimed_orders: nullableInt,
    unmatched_by_source: z.record(z.string(), z.object({ orders: int, revenue_paise: int })),
  })
  .transform((row) => ({
    shopifyOrders: row.shopify_orders,
    shopifyRevenuePaise: row.shopify_revenue_paise,
    matchedOrders: row.matched_orders,
    matchedRevenuePaise: row.matched_revenue_paise,
    claimedRevenuePaise: row.claimed_revenue_paise,
    overClaimedOrders: row.over_claimed_orders,
    unmatched: Object.entries(row.unmatched_by_source).map(([source, value]) => ({
      source,
      orders: value.orders,
      revenuePaise: value.revenue_paise,
    })),
  }));
export type RevenueTotals = z.output<typeof truthSchema>;

const historySchema = z.object({ has_orders: z.boolean() });

export type ReviewAction = {
  readonly id: string;
  readonly title: string;
  readonly priority: (typeof PRIORITIES)[number];
  readonly checkKey: CheckKey;
  readonly skillTitle: string | null;
  readonly fromAdDraft: boolean;
  readonly fromPageCheck: boolean;
  readonly impactPaise: number | null;
};

export type ReviewQueue = {
  readonly open: number;
  readonly estimated: number;
  readonly impactPaise: number | null;
  readonly top: readonly ReviewAction[];
};

export type HomeData = {
  readonly hasOrders: boolean;
  readonly kpis: HomeKpis;
  readonly previous: HomeKpis;
  readonly channels: readonly ChannelSummary[];
  readonly running: readonly RunningCampaign[];
  readonly segments: readonly SegmentSize[];
  readonly review: ReviewQueue;
  readonly aiVisibility: AiVisibility;
};

const aiVisibilitySchema = z
  .object({ week: z.string(), mention_rate: z.coerce.number(), topics: int })
  .transform((row) => ({ kind: "week" as const, week: row.week, mentionRate: row.mention_rate, topics: row.topics }));
export type AiVisibility =
  { readonly kind: "not_connected" } | { readonly kind: "no_week" } | z.output<typeof aiVisibilitySchema>;

async function aiVisibility(db: Database, query: InsightQuery): Promise<AiVisibility> {
  const [connected] = await db
    .select({ id: connections.id })
    .from(connections)
    .where(and(eq(connections.clientId, query.clientId), eq(connections.kind, "citeladder")))
    .limit(1);
  if (connected === undefined) return { kind: "not_connected" };
  const weekly = cleanObject(query.clientId, "visibility_weekly");
  const rows = await db.execute(sql`
    select week::text as week, avg(mention_rate) as mention_rate, count(*)::int as topics
    from ${weekly}
    where week = (
      select max(week) from ${weekly}
      where week <= ${query.period.to}::date and week > ${query.period.from}::date - 7
    )
    group by week`);
  return rows.length === 0 ? { kind: "no_week" } : first(rows, aiVisibilitySchema);
}

export type CheckSummary = {
  readonly text: string;
  readonly finishedAt: Date;
  readonly actionIds: readonly string[];
};

export type RevenueTruthData = {
  readonly hasOrders: boolean;
  readonly totals: RevenueTotals;
  readonly channels: readonly ChannelSummary[];
  readonly summary: CheckSummary | null;
};

type Days = Pick<PeriodRange, "from" | "to">;

export type InsightQuery = {
  readonly clientId: string;
  readonly timeZone: string;
  readonly period: Days;
};

export function cleanObject(clientId: string, name: string): SQL {
  return sql`${sql.identifier(cleanSchemaName(clientId))}.${sql.identifier(name)}`;
}

export function viewCall(query: InsightQuery, name: string, range: Days): SQL {
  const fn = cleanObject(query.clientId, name);
  return sql`${fn}(${range.from}::date, ${addDays(range.to, 1)}::date, ${query.timeZone})`;
}

function first<T>(rows: readonly unknown[], schema: z.ZodType<T>): T {
  return schema.parse(rows[0]);
}

async function hasOrders(db: Database, clientId: string): Promise<boolean> {
  const orders = cleanObject(clientId, "orders");
  const rows = await db.execute(sql`select exists (select 1 from ${orders} where channel = 'shopify') as has_orders`);
  return first(rows, historySchema).has_orders;
}

const adDaySchema = z.object({ through: z.string().nullable() });

export async function adDataThrough(db: Database, clientId: string): Promise<string | null> {
  const rows = await db.execute(sql`
    select coalesce(min(newest) filter (where live), max(newest))::text as through
    from (
      select platform, max(date) as newest,
        exists (
          select 1 from ${cleanObject(clientId, "campaigns")} c where c.platform = a.platform and c.status = 'live'
        ) as live
      from ${cleanObject(clientId, "ad_daily")} a
      where platform in ('meta', 'google')
      group by platform
    ) platforms`);
  return first(rows, adDaySchema).through;
}

export async function channelSummary(db: Database, query: InsightQuery): Promise<ChannelSummary[]> {
  const rows = await db.execute(sql`select * from ${viewCall(query, "v_channel_summary", query.period)}`);
  return rows.map((row) => channelSchema.parse(row));
}

const priorityRank = sql`array_position(array[${sql.join(
  PRIORITIES.map((priority) => sql`${priority}`),
  sql`, `,
)}]::text[], ${actions.priority})`;

export async function reviewQueue(db: Database, clientId: string): Promise<ReviewQueue> {
  const rows = await db
    .select({
      id: actions.id,
      title: actions.title,
      priority: actions.priority,
      checkKey: actions.checkKey,
      skillTitle: skillTitleColumn,
      fromAdDraft: fromAdDraftColumn,
      fromPageCheck: fromPageCheckColumn,
      impactPaise: actions.estImpactPaiseMonth,
      open: sql<number>`count(*) over ()`,
      estimated: sql<number>`count(${actions.estImpactPaiseMonth}) over ()`,
      impact_paise: sql<number | null>`sum(${actions.estImpactPaiseMonth}) over ()`,
    })
    .from(actions)
    .where(and(eq(actions.clientId, clientId), eq(actions.status, "to_review")))
    .orderBy(sql`${actions.estImpactPaiseMonth} desc nulls last`, priorityRank, desc(actions.createdAt))
    .limit(LIMITS.homeActionRows);
  const counted = rows.length === 0 ? { open: 0, estimated: 0, impact_paise: null } : first(rows, reviewTotalsSchema);
  return {
    open: counted.open,
    estimated: counted.estimated,
    impactPaise: counted.impact_paise,
    top: rows.map((row) => ({
      id: row.id,
      title: row.title,
      priority: row.priority,
      checkKey: row.checkKey,
      skillTitle: row.skillTitle,
      fromAdDraft: row.fromAdDraft,
      fromPageCheck: row.fromPageCheck,
      impactPaise: row.impactPaise,
    })),
  };
}

export type KpiPair = { readonly hasOrders: boolean; readonly kpis: HomeKpis; readonly previous: HomeKpis };

export async function homeKpis(
  db: Database,
  query: InsightQuery & { readonly previous: PeriodRange },
): Promise<KpiPair> {
  const [orders, current, previous] = await Promise.all([
    hasOrders(db, query.clientId),
    db.execute(sql`select * from ${viewCall(query, "v_home_kpis", query.period)}`),
    db.execute(sql`select * from ${viewCall(query, "v_home_kpis", query.previous)}`),
  ]);
  return { hasOrders: orders, kpis: first(current, kpiSchema), previous: first(previous, kpiSchema) };
}

export async function homeData(
  db: Database,
  query: InsightQuery & { readonly previous: PeriodRange },
): Promise<HomeData> {
  const segments = cleanObject(query.clientId, "v_segment_summary");
  const [totals, channels, running, segmentRows, review, visibility] = await Promise.all([
    homeKpis(db, query),
    channelSummary(db, query),
    db.execute(sql`
      select platform, name, revenue_paise from (
        select distinct on (platform) platform, name, revenue_paise
        from ${viewCall(query, "v_campaign_summary", query.period)}
        where status = 'live'
        order by platform, revenue_paise desc nulls last, name
      ) best
      order by revenue_paise desc nulls last, name
      limit ${LIMITS.homeListRows}`),
    db.execute(sql`select segment_id, name, size from ${segments} limit ${LIMITS.homeListRows}`),
    reviewQueue(db, query.clientId),
    aiVisibility(db, query),
  ]);
  return {
    ...totals,
    channels,
    running: running.map((row) => runningSchema.parse(row)),
    segments: segmentRows.map((row) => segmentSchema.parse(row)),
    review,
    aiVisibility: visibility,
  };
}

export async function latestSummary(
  db: Database,
  check: { readonly clientId: string; readonly checkKey: CheckKey },
): Promise<CheckSummary | null> {
  const { clientId } = check;
  const [run] = await db
    .select({ id: agentRuns.id, summary: agentRuns.summary, finishedAt: agentRuns.finishedAt })
    .from(agentRuns)
    .where(
      and(
        eq(agentRuns.clientId, clientId),
        eq(agentRuns.checkKey, check.checkKey),
        eq(agentRuns.status, "ok"),
        isNotNull(agentRuns.finishedAt),
      ),
    )
    .orderBy(desc(agentRuns.finishedAt))
    .limit(1);
  if (run === undefined || run.summary === null || run.finishedAt === null) return null;
  const raised = await db
    .select({ id: actions.id })
    .from(actions)
    .where(and(eq(actions.clientId, clientId), eq(actions.runId, run.id), eq(actions.status, "to_review")))
    .limit(LIMITS.actionsPerRun);
  return { text: run.summary, finishedAt: run.finishedAt, actionIds: raised.map((row) => row.id) };
}

export async function revenueTruthData(db: Database, query: InsightQuery): Promise<RevenueTruthData> {
  const [orders, totals, channels, summary] = await Promise.all([
    hasOrders(db, query.clientId),
    db.execute(sql`select * from ${viewCall(query, "v_revenue_truth", query.period)}`),
    channelSummary(db, query),
    latestSummary(db, { clientId: query.clientId, checkKey: "revenue_truth" }),
  ]);
  return { hasOrders: orders, totals: first(totals, truthSchema), channels, summary };
}

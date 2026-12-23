import {
  AD_PLATFORMS,
  CHANNELS,
  LEAD_ORIGINS,
  LEAD_STAGES,
  LIMITS,
  PLATFORMS,
  type LeadStage,
  type PeriodRange,
  type Platform,
} from "@citeladder/core";
import { desc, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { cleanTablesFor } from "./clean.ts";
import type { CleanTables } from "./clean-schema.ts";
import type { Database } from "./connection.ts";
import { cleanObject, reviewQueue, viewCall, type InsightQuery, type ReviewQueue } from "./insights.ts";

const int = z.coerce.number().int();
const nullableInt = int.nullable();
const nullableFloat = z.coerce.number().nullable();

const outcomes = {
  leads: int,
  qualified: int,
  customers: int,
  valued_customers: int,
  revenue_paise: nullableInt,
};

const kpiSchema = z
  .object({
    ...outcomes,
    priced_leads: int,
    priced_qualified: int,
    priced_customers: int,
    spend_paise: nullableInt,
    cost_per_lead_paise: nullableInt,
    cost_per_qualified_lead_paise: nullableInt,
    cost_per_customer_paise: nullableInt,
    claimed_leads: nullableFloat,
    ad_leads: int,
    over_claimed_leads: nullableInt,
  })
  .transform((row) => ({
    leads: row.leads,
    qualified: row.qualified,
    customers: row.customers,
    valuedCustomers: row.valued_customers,
    revenuePaise: row.revenue_paise,
    pricedLeads: row.priced_leads,
    pricedQualified: row.priced_qualified,
    pricedCustomers: row.priced_customers,
    spendPaise: row.spend_paise,
    costPerLeadPaise: row.cost_per_lead_paise,
    costPerQualifiedLeadPaise: row.cost_per_qualified_lead_paise,
    costPerCustomerPaise: row.cost_per_customer_paise,
    claimedLeads: row.claimed_leads,
    adLeads: row.ad_leads,
    overClaimedLeads: row.over_claimed_leads,
  }));
export type LeadKpis = z.output<typeof kpiSchema>;

const channelSchema = z
  .discriminatedUnion("kind", [
    z.object({
      kind: z.literal("channel"),
      source: z.enum(CHANNELS),
      ...outcomes,
      spend_paise: nullableInt,
      claimed_leads: nullableFloat,
    }),
    z.object({
      kind: z.literal("unmatched"),
      source: z.enum(LEAD_ORIGINS),
      ...outcomes,
      spend_paise: z.null(),
      claimed_leads: z.null(),
    }),
  ])
  .transform((row) => {
    const shared = {
      leads: row.leads,
      qualified: row.qualified,
      customers: row.customers,
      valuedCustomers: row.valued_customers,
      revenuePaise: row.revenue_paise,
    };
    return row.kind === "channel"
      ? {
          kind: row.kind,
          source: row.source,
          spendPaise: row.spend_paise,
          claimedLeads: row.claimed_leads,
          ...shared,
        }
      : { kind: row.kind, source: row.source, ...shared };
  });
export type LeadChannel = z.output<typeof channelSchema>;

const adPlatforms: readonly Platform[] = AD_PLATFORMS;

const campaignSchema = z
  .object({
    platform: z.enum(PLATFORMS),
    campaign_id: z.string(),
    name: z.string(),
    status: z.string().nullable(),
    ...outcomes,
    spend_paise: nullableInt,
    claimed_leads: nullableFloat,
    cost_per_lead_paise: nullableInt,
    cost_per_qualified_lead_paise: nullableInt,
    cost_per_customer_paise: nullableInt,
  })
  .transform((row) => ({
    platform: row.platform,
    isAd: adPlatforms.includes(row.platform),
    campaignId: row.campaign_id,
    name: row.name,
    status: row.status,
    leads: row.leads,
    qualified: row.qualified,
    customers: row.customers,
    valuedCustomers: row.valued_customers,
    revenuePaise: row.revenue_paise,
    spendPaise: row.spend_paise,
    claimedLeads: row.claimed_leads,
    costPerLeadPaise: row.cost_per_lead_paise,
    costPerQualifiedLeadPaise: row.cost_per_qualified_lead_paise,
    costPerCustomerPaise: row.cost_per_customer_paise,
  }));
export type LeadCampaignRow = z.output<typeof campaignSchema>;

export async function leadKpis(db: Database, query: InsightQuery): Promise<LeadKpis> {
  const [row] = await db.execute(sql`select * from ${viewCall(query, "v_lead_kpis", query.period)}`);
  return kpiSchema.parse(row);
}

export async function leadChannels(db: Database, query: InsightQuery): Promise<LeadChannel[]> {
  const rows = await db.execute(sql`select * from ${viewCall(query, "v_lead_channels", query.period)}`);
  return rows.map((row) => channelSchema.parse(row));
}

export async function leadCampaigns(db: Database, query: InsightQuery): Promise<LeadCampaignRow[]> {
  const rows = await db.execute(
    sql`select * from ${viewCall(query, "v_lead_campaigns", query.period)} limit ${LIMITS.leadBoardRows}`,
  );
  return rows.map((row) => campaignSchema.parse(row));
}

const stageSchema = z.object({ stage: z.enum(LEAD_STAGES), leads: int });
export type LeadStageCount = { readonly stage: LeadStage; readonly leads: number };

async function leadStages(db: Database, query: InsightQuery): Promise<LeadStageCount[]> {
  const rows = await db.execute(
    sql`select stage, count(*) as leads from ${viewCall(query, "period_leads", query.period)} group by stage`,
  );
  const counted = new Map(rows.map((row) => stageSchema.parse(row)).map((row) => [row.stage, row.leads]));
  return LEAD_STAGES.map((stage) => ({ stage, leads: counted.get(stage) ?? 0 }));
}

export async function hasLeads(db: Database, clientId: string): Promise<boolean> {
  const rows = await db.execute(sql`select exists (select 1 from ${cleanObject(clientId, "leads")}) as found`);
  return z.object({ found: z.boolean() }).parse(rows[0]).found;
}

export type LeadBoard = {
  readonly hasLeads: boolean;
  readonly kpis: LeadKpis;
  readonly stages: readonly LeadStageCount[];
  readonly channels: readonly LeadChannel[];
  readonly campaigns: readonly LeadCampaignRow[];
};

export async function leadBoard(db: Database, query: InsightQuery): Promise<LeadBoard> {
  const [found, kpis, stages, channels, campaigns] = await Promise.all([
    hasLeads(db, query.clientId),
    leadKpis(db, query),
    leadStages(db, query),
    leadChannels(db, query),
    leadCampaigns(db, query),
  ]);
  return { hasLeads: found, kpis, stages, channels, campaigns };
}

const outcomeSchema = z
  .object({
    platform: z.enum(PLATFORMS),
    campaign_id: z.string(),
    leads: int,
    customers: int,
    valued_customers: int,
    revenue_paise: nullableInt,
  })
  .transform((row) => ({
    platform: row.platform,
    campaignId: row.campaign_id,
    leads: row.leads,
    customers: row.customers,
    valuedCustomers: row.valued_customers,
    revenuePaise: row.revenue_paise,
  }));
export type LeadOutcome = z.output<typeof outcomeSchema>;
export type LeadOutcomes = { readonly hasLeads: boolean; readonly rows: readonly LeadOutcome[] };

export async function leadOutcomes(
  db: Database,
  query: InsightQuery & { readonly campaignIds: readonly string[] },
): Promise<LeadOutcomes> {
  const [found, rows] = await Promise.all([
    hasLeads(db, query.clientId),
    db.execute(sql`
      select platform, campaign_id, leads, customers, valued_customers, revenue_paise
      from ${viewCall(query, "v_lead_campaigns", query.period)}
      where leads > 0 and campaign_id = any(${sql.param(query.campaignIds)}::text[])`),
  ]);
  return { hasLeads: found, rows: rows.map((row) => outcomeSchema.parse(row)) };
}

const runningSchema = z
  .object({ platform: z.enum(PLATFORMS), campaign_id: z.string(), name: z.string(), leads: int })
  .transform((row) => ({ platform: row.platform, campaignId: row.campaign_id, name: row.name, leads: row.leads }));

async function runningForLeads(db: Database, query: InsightQuery) {
  const rows = await db.execute(sql`
    select live.platform, live.campaign_id, live.name, coalesce(figures.leads, 0) as leads
    from ${viewCall(query, "v_campaign_summary", query.period)} live
    left join ${viewCall(query, "v_lead_campaigns", query.period)} figures
      on figures.platform = live.platform and figures.campaign_id = live.campaign_id
    where live.status = 'live'
    order by leads desc, figures.spend_paise desc nulls last, live.name
    limit ${LIMITS.homeListRows}`);
  return rows.map((row) => runningSchema.parse(row));
}

export type LeadHomeData = {
  readonly hasLeads: boolean;
  readonly kpis: LeadKpis;
  readonly previousLeads: number;
  readonly channels: readonly LeadChannel[];
  readonly running: readonly z.output<typeof runningSchema>[];
  readonly review: ReviewQueue;
};

export async function leadHome(
  db: Database,
  query: InsightQuery & { readonly previous: PeriodRange },
): Promise<LeadHomeData> {
  const [found, kpis, previous, channels, running, review] = await Promise.all([
    hasLeads(db, query.clientId),
    leadKpis(db, query),
    leadKpis(db, { ...query, period: query.previous }),
    leadChannels(db, query),
    runningForLeads(db, query),
    reviewQueue(db, query.clientId),
  ]);
  return { hasLeads: found, kpis, previousLeads: previous.leads, channels, running, review };
}

export type LeadTruthData = {
  readonly hasLeads: boolean;
  readonly kpis: LeadKpis;
  readonly channels: readonly LeadChannel[];
};

export async function leadTruth(db: Database, query: InsightQuery): Promise<LeadTruthData> {
  const [found, kpis, channels] = await Promise.all([
    hasLeads(db, query.clientId),
    leadKpis(db, query),
    leadChannels(db, query),
  ]);
  return { hasLeads: found, kpis, channels };
}

export async function hasCrmLeads(db: Database, clientId: string): Promise<boolean> {
  const { leads } = cleanTablesFor(clientId);
  return (await db.$count(leads, ne(leads.recordSource, "csv"))) > 0;
}

export type LeadImportRow = CleanTables["leadImports"]["$inferSelect"];

export function leadImportHistory(db: Database, clientId: string): Promise<LeadImportRow[]> {
  const { leadImports } = cleanTablesFor(clientId);
  return db
    .select()
    .from(leadImports)
    .orderBy(desc(leadImports.uploadedAt), desc(leadImports.importId))
    .limit(LIMITS.leadImportRows);
}

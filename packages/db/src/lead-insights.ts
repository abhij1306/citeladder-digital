import { AD_PLATFORMS, CHANNELS, LEAD_ORIGINS, PLATFORMS, type Platform } from "@citeladder/core";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "./connection.ts";
import { viewCall, type InsightQuery } from "./insights.ts";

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
    channel_leads: int,
    channel_qualified: int,
    channel_customers: int,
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
    channelLeads: row.channel_leads,
    channelQualified: row.channel_qualified,
    channelCustomers: row.channel_customers,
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
  const rows = await db.execute(sql`select * from ${viewCall(query, "v_lead_campaigns", query.period)}`);
  return rows.map((row) => campaignSchema.parse(row));
}

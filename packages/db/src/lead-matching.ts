import { CHANNEL_OF_PLATFORM, indexLeadCampaigns, LIMITS, matchLead, PLATFORMS } from "@citeladder/core";
import { asc, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import type { CleanTables } from "./clean-schema.ts";
import type { Database } from "./connection.ts";

type Executor = Pick<Database, "select" | "insert">;

const campaignSchema = z.object({
  platform: z.enum(PLATFORMS),
  campaignId: z.string(),
  name: z.string(),
  utmCampaign: z.string().nullable(),
});

type LeadKey = { readonly recordSource: string; readonly leadRef: string };

export async function matchLeads(db: Executor, tables: CleanTables): Promise<number> {
  const { campaigns, leads, leadAttribution } = tables;
  const page = async (after: LeadKey | null, index: ReturnType<typeof indexLeadCampaigns> | null): Promise<number> => {
    const batch = await db
      .select()
      .from(leads)
      .where(
        after === null
          ? undefined
          : sql`(${leads.recordSource}, ${leads.leadRef}) > (${after.recordSource}, ${after.leadRef})`,
      )
      .orderBy(asc(leads.recordSource), asc(leads.leadRef))
      .limit(LIMITS.writeBatchRows);
    const last = batch.at(-1);
    if (last === undefined) return 0;
    const known = index ?? (await campaignIndex(db, campaigns));
    await db
      .insert(leadAttribution)
      .values(
        batch.map((lead) => {
          const found = matchLead(lead, known);
          return {
            recordSource: lead.recordSource,
            leadRef: lead.leadRef,
            ...found,
            channel: found.platform === null ? null : CHANNEL_OF_PLATFORM[found.platform],
          };
        }),
      )
      .onConflictDoUpdate({
        target: [leadAttribution.recordSource, leadAttribution.leadRef],
        set: Object.fromEntries(
          (["method", "channel", "platform", "campaignId", "origin"] as const).map((key) => [
            key,
            sql.raw(`excluded."${leadAttribution[key].name}"`),
          ]),
        ),
        setWhere: sql`(${leadAttribution.method}, ${leadAttribution.channel}, ${leadAttribution.platform}, ${leadAttribution.campaignId}, ${leadAttribution.origin}) is distinct from (excluded.method, excluded.channel, excluded.platform, excluded.campaign_id, excluded.origin)`,
      });
    return batch.length + (batch.length < LIMITS.writeBatchRows ? 0 : await page(last, known));
  };
  return page(null, null);
}

async function campaignIndex(db: Executor, campaigns: CleanTables["campaigns"]) {
  const rows = await db
    .select({
      platform: campaigns.platform,
      campaignId: campaigns.campaignId,
      name: campaigns.name,
      utmCampaign: campaigns.utmCampaign,
    })
    .from(campaigns)
    .where(inArray(campaigns.platform, [...PLATFORMS]));
  return indexLeadCampaigns(rows.map((row) => campaignSchema.parse(row)));
}

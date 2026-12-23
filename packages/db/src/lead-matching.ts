import {
  CHANNEL_OF_PLATFORM,
  inBatches,
  indexLeadCampaigns,
  LIMITS,
  matchLead,
  PLATFORMS,
  type LeadRecordSource,
} from "@citeladder/core";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { cleanTablesFor } from "./clean.ts";
import type { CleanTables } from "./clean-schema.ts";
import type { Database } from "./connection.ts";

export type LeadTx = Parameters<Parameters<Database["transaction"]>[0]>[0];
type Executor = Pick<Database, "select" | "insert">;
type Lead = CleanTables["leads"]["$inferSelect"];
export type CampaignIndex = ReturnType<typeof indexLeadCampaigns>;

const campaignSchema = z.object({
  platform: z.enum(PLATFORMS),
  campaignId: z.string(),
  name: z.string(),
  utmCampaign: z.string().nullable(),
});

export async function lockLeads(tx: LeadTx, clientId: string): Promise<void> {
  const lock = `leads:${clientId}`;
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${lock}, 0))`);
}

export async function matchLeads(db: Database, clientId: string): Promise<number> {
  const tables = cleanTablesFor(clientId);
  const { leads } = tables;
  const known = await campaignIndex(db, tables.campaigns);
  const page = async (after: Lead | null): Promise<number> => {
    const batch = await db.transaction(async (tx) => {
      await lockLeads(tx, clientId);
      const rows = await tx
        .select()
        .from(leads)
        .where(
          after === null
            ? undefined
            : sql`(${leads.recordSource}, ${leads.leadRef}) > (${after.recordSource}, ${after.leadRef})`,
        )
        .orderBy(asc(leads.recordSource), asc(leads.leadRef))
        .limit(LIMITS.writeBatchRows);
      await writeMatches(tx, { tables, rows, known });
      return rows;
    });
    const last = batch.at(-1);
    return batch.length + (last === undefined || batch.length < LIMITS.writeBatchRows ? 0 : await page(last));
  };
  return page(null);
}

export async function matchUploadedLeads(
  tx: LeadTx,
  tables: CleanTables,
  uploaded: {
    readonly recordSource: LeadRecordSource;
    readonly refs: readonly string[];
    readonly known: CampaignIndex;
  },
): Promise<void> {
  const { leads } = tables;
  const { known } = uploaded;
  await inBatches(uploaded.refs, async (refs) => {
    const rows = await tx
      .select()
      .from(leads)
      .where(and(eq(leads.recordSource, uploaded.recordSource), inArray(leads.leadRef, refs)));
    await writeMatches(tx, { tables, rows, known });
    return [];
  });
}

async function writeMatches(
  tx: LeadTx,
  input: { readonly tables: CleanTables; readonly rows: readonly Lead[]; readonly known: CampaignIndex },
): Promise<void> {
  const { leadAttribution } = input.tables;
  if (input.rows.length === 0) return;
  await tx
    .insert(leadAttribution)
    .values(
      input.rows.map((lead) => {
        const found = matchLead(lead, input.known);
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
}

export async function campaignIndex(
  db: Executor,
  campaigns: CleanTables["campaigns"],
): Promise<CampaignIndex> {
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

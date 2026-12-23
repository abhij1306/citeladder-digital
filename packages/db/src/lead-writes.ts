import { inBatches, isQualifiedStage, type LeadRecordSource } from "@citeladder/core";
import { or, sql, type SQL } from "drizzle-orm";
import type { CleanTables } from "./clean-schema.ts";
import type { LeadRow } from "./lead-format.ts";
import type { LeadTx } from "./lead-matching.ts";

export type LeadWrite = LeadRow & { readonly contactKey?: string | null };

const REPLACED = [
  "contactKey",
  "createdAt",
  "stage",
  "valuePaise",
  "sourceLabel",
  "utmSource",
  "utmMedium",
  "utmCampaign",
  "referrerDomain",
  "campaignId",
  "campaignName",
] as const;

function mergedColumns(
  leads: CleanTables["leads"],
  seenAt: Date,
): Record<(typeof REPLACED)[number] | "qualified" | "qualifiedAt" | "wonAt", SQL> {
  const seen = sql`${seenAt.toISOString()}::timestamptz`;
  const qualified = sql`(excluded.qualified or (excluded.stage = 'lost' and ${leads.qualified}))`;
  const incoming = (key: (typeof REPLACED)[number]) => sql.raw(`excluded."${leads[key].name}"`);
  return {
    contactKey: incoming("contactKey"),
    createdAt: incoming("createdAt"),
    stage: incoming("stage"),
    valuePaise: incoming("valuePaise"),
    sourceLabel: incoming("sourceLabel"),
    utmSource: incoming("utmSource"),
    utmMedium: incoming("utmMedium"),
    utmCampaign: incoming("utmCampaign"),
    referrerDomain: incoming("referrerDomain"),
    campaignId: incoming("campaignId"),
    campaignName: incoming("campaignName"),
    qualified,
    qualifiedAt: sql`case when ${qualified} then coalesce(excluded.qualified_at, ${leads.qualifiedAt}, case when not ${leads.qualified} then ${seen} end) end`,
    wonAt: sql`case when excluded.stage = 'won' then coalesce(excluded.won_at, ${leads.wonAt}, case when ${leads.stage} <> 'won' then ${seen} end) end`,
  };
}

export async function writeLeads(
  tx: LeadTx,
  input: {
    readonly leads: CleanTables["leads"];
    readonly recordSource: LeadRecordSource;
    readonly rows: readonly LeadWrite[];
    readonly now: Date;
  },
): Promise<{ readonly added: number; readonly changed: number }> {
  const { leads, now } = input;
  const merged = mergedColumns(leads, now);
  const changed = [...REPLACED, "qualified", "qualifiedAt", "wonAt"] as const;
  const changes = or(...changed.map((key) => sql`${leads[key]} is distinct from ${merged[key]}`));
  const written = await inBatches(input.rows, (batch) =>
    tx
      .insert(leads)
      .values(
        batch.map((row) => ({
          ...row,
          recordSource: input.recordSource,
          qualified: isQualifiedStage(row.stage) || row.qualifiedAt !== null,
          updatedAt: now,
        })),
      )
      .onConflictDoUpdate({
        target: [leads.recordSource, leads.leadRef],
        set: { ...merged, updatedAt: now },
        ...(changes === undefined ? {} : { setWhere: changes }),
      })
      .returning({ added: sql<boolean>`(xmax = 0)` }),
  );
  const added = written.filter((row) => row.added).length;
  return { added, changed: written.length - added };
}

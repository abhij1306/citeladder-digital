import { inBatches, leadStageMapSchema, leadWord, LIMITS, isQualifiedStage, type LeadStage } from "@citeladder/core";
import { eq, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { cleanTablesFor } from "./clean.ts";
import type { CleanTables } from "./clean-schema.ts";
import type { Database } from "./connection.ts";
import { parseLeads, type LeadRow } from "./lead-format.ts";
import { lockLeads, matchUploadedLeads, type LeadTx } from "./lead-matching.ts";
import type { ReportRejection } from "./report-formats.ts";
import { clients } from "./schema.ts";

export const leadUploadSchema = z.object({
  csv: z
    .string()
    .min(1)
    .refine((csv) => Buffer.byteLength(csv) <= LIMITS.leadFileBytes, "is larger than the upload limit"),
  stages: leadStageMapSchema
    .refine((stages) => Object.keys(stages).length <= LIMITS.leadStageWords, "has too many stages")
    .default({}),
});

export type LeadUpload = z.infer<typeof leadUploadSchema> & {
  readonly clientId: string;
  readonly uploadedBy: string;
  readonly now: Date;
};

export type LeadImportResult =
  | { readonly kind: "imported"; readonly rowsRead: number; readonly added: number; readonly changed: number }
  | { readonly kind: "unknown_stages"; readonly rowsRead: number; readonly words: readonly string[] }
  | {
      readonly kind: "rejected";
      readonly rowsRead: number;
      readonly rowsRejected: number;
      readonly rejections: readonly ReportRejection[];
    };

const RECORD_SOURCE = "csv" as const;
const REPLACED = [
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

async function writeLeads(
  tx: LeadTx,
  input: { readonly leads: CleanTables["leads"]; readonly rows: readonly LeadRow[]; readonly now: Date },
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
          recordSource: RECORD_SOURCE,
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

async function stageWords(tx: LeadTx, tables: CleanTables): Promise<ReadonlyMap<string, LeadStage>> {
  const rows = await tx.select().from(tables.leadStageMap);
  return new Map(rows.map((row) => [row.word, row.stage]));
}

async function saveStageWords(tx: LeadTx, tables: CleanTables, chosen: ReadonlyMap<string, LeadStage>): Promise<void> {
  if (chosen.size === 0) return;
  const table = tables.leadStageMap;
  await tx
    .insert(table)
    .values([...chosen].map(([word, stage]) => ({ word, stage })))
    .onConflictDoUpdate({ target: table.word, set: { stage: sql`excluded.stage` } });
}

export async function importLeads(db: Database, input: LeadUpload): Promise<LeadImportResult> {
  const upload = { ...input, ...leadUploadSchema.parse(input) };
  const tables = cleanTablesFor(upload.clientId);
  const [client] = await db.select({ timezone: clients.timezone }).from(clients).where(eq(clients.id, upload.clientId));
  if (client === undefined) throw new Error(`unknown client ${upload.clientId}`);
  const chosen = new Map(
    Object.entries(upload.stages)
      .map(([word, stage]) => [leadWord(word), stage] as const)
      .filter(([word]) => word !== ""),
  );
  return db.transaction(async (tx) => {
    await lockLeads(tx, upload.clientId);
    const parse = parseLeads(upload.csv, {
      timeZone: client.timezone,
      now: upload.now,
      stages: new Map([...(await stageWords(tx, tables)), ...chosen]),
    });
    const by = { uploadedBy: upload.uploadedBy, uploadedAt: upload.now };
    switch (parse.kind) {
      case "unknown_stages":
        return parse;
      case "rejected":
        await tx.insert(tables.leadImports).values({
          state: "rejected",
          rowsRead: parse.rowsRead,
          rowsRejected: parse.rowsRejected,
          leadsAdded: 0,
          leadsChanged: 0,
          ...by,
        });
        return parse;
      case "parsed": {
        await saveStageWords(tx, tables, chosen);
        const { added, changed } = await writeLeads(tx, { leads: tables.leads, rows: parse.rows, now: upload.now });
        const refs = parse.rows.map((row) => row.leadRef);
        await matchUploadedLeads(tx, tables, { recordSource: RECORD_SOURCE, refs });
        const rowsRead = parse.rows.length;
        await tx.insert(tables.leadImports).values({
          state: "imported",
          rowsRead,
          rowsRejected: 0,
          leadsAdded: added,
          leadsChanged: changed,
          ...by,
        });
        return { kind: "imported", rowsRead, added, changed };
      }
      default: {
        const unreachable: never = parse;
        return unreachable;
      }
    }
  });
}

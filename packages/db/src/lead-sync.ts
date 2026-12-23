import { inBatches, LIMITS, pipelineStages, type LeadRecordSource, type LeadStage } from "@citeladder/core";
import { and, asc, eq, gt, inArray } from "drizzle-orm";
import { cleanTablesFor } from "./clean.ts";
import type { Database } from "./connection.ts";
import { looksLikePhone } from "./lead-format.ts";
import { stageWords } from "./lead-imports.ts";
import { campaignIndex, lockLeads, matchUploadedLeads, type CampaignIndex } from "./lead-matching.ts";
import { writeLeads, type LeadWrite } from "./lead-writes.ts";
import { clients } from "./schema.ts";

export type CrmLeadRecord = {
  readonly leadRef: string;
  readonly createdAt: Date;
  readonly stage: string;
  readonly closeDate: Date | null;
  readonly amount: { readonly paise: number; readonly currency: string } | null;
  readonly contactKey: string | null;
  readonly sourceLabel: string | null;
  readonly utmSource: string | null;
  readonly utmMedium: string | null;
  readonly utmCampaign: string | null;
  readonly campaignId: string | null;
};

export type CrmLeadSync = {
  readonly clientId: string;
  readonly recordSource: Exclude<LeadRecordSource, "csv">;
  readonly pipeline: readonly { readonly value: string; readonly label: string }[];
  readonly leads: readonly CrmLeadRecord[];
  readonly now: Date;
};

export type CrmLeadCounts = {
  readonly leads: number;
  readonly added: number;
  readonly changed: number;
  readonly removed: number;
};

function plainLabel(value: string | null): string | null {
  if (value === null || Buffer.byteLength(value) > LIMITS.externalIdBytes) return null;
  return value.includes("@") || looksLikePhone(value) ? null : value;
}

function campaignRef(value: string | null, known: CampaignIndex): string | null {
  const id = value?.trim() ?? "";
  return known.byId.has(id) ? id : plainLabel(value);
}

type Reading = {
  readonly stages: ReadonlyMap<string, LeadStage>;
  readonly currency: string;
  readonly known: CampaignIndex;
  readonly now: Date;
};

function leadWrite(lead: CrmLeadRecord, { stages, currency, known, now }: Reading): LeadWrite {
  const stage = stages.get(lead.stage) ?? "new";
  const won = stage === "won";
  return {
    leadRef: lead.leadRef,
    createdAt: lead.createdAt,
    stage,
    qualifiedAt: null,
    wonAt: won && lead.closeDate !== null && lead.closeDate <= now ? lead.closeDate : null,
    valuePaise: won && lead.amount?.currency === currency ? lead.amount.paise : null,
    contactKey: lead.contactKey,
    sourceLabel: plainLabel(lead.sourceLabel),
    utmSource: plainLabel(lead.utmSource),
    utmMedium: plainLabel(lead.utmMedium),
    utmCampaign: plainLabel(lead.utmCampaign),
    referrerDomain: null,
    campaignId: campaignRef(lead.campaignId, known),
    campaignName: null,
  };
}

type Turns = {
  readonly db: Database;
  readonly clientId: string;
  readonly recordSource: LeadRecordSource;
};

async function writeInTurns(
  { db, clientId, recordSource }: Turns,
  input: { readonly rows: readonly LeadWrite[]; readonly known: CampaignIndex; readonly now: Date },
): Promise<{ readonly added: number; readonly changed: number }> {
  const tables = cleanTablesFor(clientId);
  const written = await inBatches(input.rows, (rows) =>
    db.transaction(async (tx) => {
      await lockLeads(tx, clientId);
      const counts = await writeLeads(tx, { leads: tables.leads, recordSource, rows, now: input.now });
      const refs = rows.map((row) => row.leadRef);
      await matchUploadedLeads(tx, tables, { recordSource, refs, known: input.known });
      return [counts];
    }),
  );
  return {
    added: written.reduce((sum, counts) => sum + counts.added, 0),
    changed: written.reduce((sum, counts) => sum + counts.changed, 0),
  };
}

async function removeMissing(
  { db, clientId, recordSource }: Turns,
  kept: ReadonlySet<string>,
): Promise<number> {
  const { leads } = cleanTablesFor(clientId);
  const page = async (after: string): Promise<number> => {
    const { last, removed } = await db.transaction(async (tx) => {
      await lockLeads(tx, clientId);
      const stored = await tx
        .select({ leadRef: leads.leadRef })
        .from(leads)
        .where(and(eq(leads.recordSource, recordSource), gt(leads.leadRef, after)))
        .orderBy(asc(leads.leadRef))
        .limit(LIMITS.writeBatchRows);
      const gone = stored.map((row) => row.leadRef).filter((ref) => !kept.has(ref));
      if (gone.length > 0) {
        await tx.delete(leads).where(and(eq(leads.recordSource, recordSource), inArray(leads.leadRef, gone)));
      }
      return { last: stored.length < LIMITS.writeBatchRows ? undefined : stored.at(-1), removed: gone.length };
    });
    return removed + (last === undefined ? 0 : await page(last.leadRef));
  };
  return page("");
}

export async function syncCrmLeads(db: Database, input: CrmLeadSync): Promise<CrmLeadCounts> {
  const { clientId, recordSource, now } = input;
  const tables = cleanTablesFor(clientId);
  const [client] = await db.select({ currency: clients.currency }).from(clients).where(eq(clients.id, clientId));
  if (client === undefined) throw new Error(`unknown client ${clientId}`);
  const [chosen, known] = await Promise.all([stageWords(db, tables), campaignIndex(db, tables.campaigns)]);
  const reading = { stages: pipelineStages(input.pipeline, chosen), currency: client.currency, known, now };
  const byRef = new Map(input.leads.map((lead) => [lead.leadRef, leadWrite(lead, reading)]));
  const turns = { db, clientId, recordSource };
  const counts = await writeInTurns(turns, { rows: [...byRef.values()], known, now });
  const removed = await removeMissing(turns, new Set(byRef.keys()));
  return { leads: byRef.size, ...counts, removed };
}

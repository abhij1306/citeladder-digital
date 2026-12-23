import { inBatches, LIMITS, pipelineStages, type LeadRecordSource, type LeadStage } from "@citeladder/core";
import { and, eq, inArray } from "drizzle-orm";
import { cleanTablesFor } from "./clean.ts";
import type { CleanTables } from "./clean-schema.ts";
import type { Database } from "./connection.ts";
import { looksLikePhone } from "./lead-format.ts";
import { stageWords } from "./lead-imports.ts";
import { lockLeads, matchUploadedLeads, type LeadTx } from "./lead-matching.ts";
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

function boundedId(value: string | null): string | null {
  return value === null || Buffer.byteLength(value) > LIMITS.externalIdBytes ? null : value;
}

type Reading = {
  readonly stages: ReadonlyMap<string, LeadStage>;
  readonly currency: string;
  readonly now: Date;
};

function leadWrite(lead: CrmLeadRecord, { stages, currency, now }: Reading): LeadWrite {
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
    campaignId: boundedId(lead.campaignId),
    campaignName: null,
  };
}

async function removeMissing(
  tx: LeadTx,
  input: {
    readonly leads: CleanTables["leads"];
    readonly recordSource: LeadRecordSource;
    readonly kept: ReadonlySet<string>;
  },
): Promise<number> {
  const { leads, recordSource } = input;
  const stored = await tx.select({ leadRef: leads.leadRef }).from(leads).where(eq(leads.recordSource, recordSource));
  const gone = stored.map((row) => row.leadRef).filter((ref) => !input.kept.has(ref));
  await inBatches(gone, async (refs) => {
    await tx.delete(leads).where(and(eq(leads.recordSource, recordSource), inArray(leads.leadRef, refs)));
    return [];
  });
  return gone.length;
}

export async function syncCrmLeads(db: Database, input: CrmLeadSync): Promise<CrmLeadCounts> {
  const { clientId, recordSource, now } = input;
  const tables = cleanTablesFor(clientId);
  const [client] = await db.select({ currency: clients.currency }).from(clients).where(eq(clients.id, clientId));
  if (client === undefined) throw new Error(`unknown client ${clientId}`);
  return db.transaction(async (tx) => {
    await lockLeads(tx, clientId);
    const stages = pipelineStages(input.pipeline, await stageWords(tx, tables));
    const byRef = new Map(
      input.leads.map((lead) => [lead.leadRef, leadWrite(lead, { stages, currency: client.currency, now })]),
    );
    const removed = await removeMissing(tx, {
      leads: tables.leads,
      recordSource,
      kept: new Set(byRef.keys()),
    });
    const counts = await writeLeads(tx, { leads: tables.leads, recordSource, rows: [...byRef.values()], now });
    await matchUploadedLeads(tx, tables, { recordSource, refs: [...byRef.keys()] });
    return { leads: byRef.size, ...counts, removed };
  });
}

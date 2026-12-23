import { z } from "zod";
import { blankToNull, requestJson } from "../kit/index.ts";
import { cursorPages, emailValue, ensureFields, PEOPLE_PAGE_SIZE, phoneValue, type TwentyConfig } from "./adapter.ts";
import { LEAD_FIELDS, opportunitiesResponseSchema, type TwentyOpportunity } from "./schemas.ts";

export type CrmLead = {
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

export type CrmLeads = {
  readonly pipeline: readonly { readonly value: string; readonly label: string }[];
  readonly leads: readonly CrmLead[];
};

const SAMPLE_DATA = "SYSTEM";
const MICROS_PER_PAISA = 10_000;
const stageOptionsSchema = z.array(z.object({ value: z.string(), label: z.string(), position: z.number() }));

function amountOf({ amount }: TwentyOpportunity): CrmLead["amount"] {
  const micros = amount?.amountMicros ?? null;
  const currency = blankToNull(amount?.currencyCode ?? undefined);
  if (micros === null || currency === null) return null;
  return { paise: Math.round(micros / MICROS_PER_PAISA), currency };
}

function leadOf(cfg: TwentyConfig, row: TwentyOpportunity): CrmLead {
  const person = row.pointOfContact ?? null;
  const contact = person === null ? null : (emailValue(person) ?? phoneValue(person));
  return {
    leadRef: row.id,
    createdAt: new Date(row.createdAt),
    stage: row.stage,
    closeDate: row.closeDate == null ? null : new Date(row.closeDate),
    amount: amountOf(row),
    contactKey: contact === null ? null : cfg.contactKey(contact),
    sourceLabel: blankToNull(row.leadSource ?? undefined),
    utmSource: blankToNull(row.utmSource ?? undefined),
    utmMedium: blankToNull(row.utmMedium ?? undefined),
    utmCampaign: blankToNull(row.utmCampaign ?? undefined),
    campaignId: blankToNull(row.adCampaignId ?? undefined),
  };
}

export async function pullLeads(cfg: TwentyConfig): Promise<CrmLeads> {
  const opportunity = await ensureFields(cfg, { object: "opportunity", fields: LEAD_FIELDS });
  const stage = opportunity.fields.find((field) => field.name === "stage");
  const options = stageOptionsSchema.parse(stage?.options ?? []);
  const leads: CrmLead[] = [];
  const pages = cursorPages(async (cursor) => {
    const response = await requestJson(cfg.http, {
      method: "GET",
      path: "/rest/opportunities",
      query: [
        ["limit", String(PEOPLE_PAGE_SIZE)],
        ["depth", "1"],
        ...(cursor === null ? [] : [["starting_after", cursor] as const]),
      ],
      schema: opportunitiesResponseSchema,
    });
    return {
      rows: response.data.opportunities,
      next: response.pageInfo.hasNextPage ? response.pageInfo.endCursor : null,
    };
  });
  for await (const rows of pages) {
    leads.push(...rows.filter((row) => row.createdBy?.source !== SAMPLE_DATA).map((row) => leadOf(cfg, row)));
  }
  return {
    pipeline: options
      .toSorted((left, right) => left.position - right.position)
      .map(({ value, label }) => ({ value, label })),
    leads,
  };
}

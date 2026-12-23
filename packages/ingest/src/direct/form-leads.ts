import { formContact, LIMITS, SOURCE_OF_PLATFORM, type AdPlatform, type FormLead } from "@citeladder/core";
import { directSource } from "@citeladder/db";
import { z } from "zod";
import { loadAccess, type AccessOf, type DirectDeps } from "./access.ts";
import { googleClient } from "./google.ts";
import { SourceTooLargeError } from "./http.ts";
import { AD_STATUSES, everyMetaRow, metaClient } from "./meta.ts";

const LEAD_OBJECTIVES: readonly (string | undefined)[] = ["OUTCOME_LEADS", "LEAD_GENERATION"];
const TEST_ANSWER = "<test lead:";

const id = z.union([z.string(), z.number()]).transform(String);
const moment = z
  .string()
  .transform((text) => new Date(text.replace(" ", "T")))
  .refine((date) => !Number.isNaN(date.getTime()), "not a time");

const leadAdSchema = z.object({ id, campaign: z.object({ id, objective: z.string().optional() }) });
const metaLeadSchema = z.object({
  id,
  created_time: moment,
  field_data: z.array(z.object({ name: z.string(), values: z.array(z.string()).default([]) })).default([]),
});

const googleLeadSchema = z.object({
  leadFormSubmissionData: z.object({
    id,
    campaign: z.string().nullish(),
    submissionDateTime: moment,
    leadFormSubmissionFields: z
      .array(z.object({ fieldType: z.string(), fieldValue: z.string().default("") }))
      .default([]),
  }),
});

type Reading = { readonly deps: DirectDeps; readonly since: Date };

export async function metaFormLeads(
  access: AccessOf<"facebook_marketing">,
  { deps, since }: Reading,
): Promise<FormLead[]> {
  const client = metaClient(access, deps);
  const ads = await everyMetaRow(
    {
      client,
      path: `/act_${access.accountId}/ads`,
      query: { fields: "id,campaign{id,objective}", effective_status: JSON.stringify(AD_STATUSES) },
      row: leadAdSchema,
    },
    LIMITS.formLeadAds,
  );
  const leads: FormLead[] = [];
  for (const ad of ads.filter(({ campaign }) => LEAD_OBJECTIVES.includes(campaign.objective))) {
    const rows = await everyMetaRow(
      {
        client,
        path: `/${ad.id}/leads`,
        query: {
          fields: "id,created_time,field_data",
          filtering: JSON.stringify([
            { field: "time_created", operator: "GREATER_THAN", value: Math.floor(since.getTime() / 1_000) },
          ]),
        },
        row: metaLeadSchema,
      },
      LIMITS.formLeadRows,
    );
    leads.push(
      ...rows
        .filter((row) => !row.field_data.some(({ values }) => values.some((value) => value.startsWith(TEST_ANSWER))))
        .map((row) => ({
          platform: "meta" as const,
          id: row.id,
          createdAt: row.created_time,
          campaignId: ad.campaign.id,
          contact: formContact(row.field_data.map(({ name, values }) => [name, values[0] ?? ""])),
        })),
    );
  }
  return leads;
}

export async function googleFormLeads(access: AccessOf<"google_ads">, { deps, since }: Reading): Promise<FormLead[]> {
  const client = googleClient(access, deps);
  const field = (name: string) => `lead_form_submission_data.${name}`;
  const query = `SELECT ${field("id")}, ${field("campaign")}, ${field("submission_date_time")}, ${field("lead_form_submission_fields")} FROM lead_form_submission_data WHERE ${field("submission_date_time")} >= '${since.toISOString().slice(0, 10)} 00:00:00'`;
  const leads: FormLead[] = [];
  let pageToken: string | null = null;
  do {
    const page: Awaited<ReturnType<typeof client.search<z.output<typeof googleLeadSchema>>>> = await client.search({
      query,
      pageToken,
      row: googleLeadSchema,
    });
    leads.push(
      ...page.rows.map(({ leadFormSubmissionData: row }) => ({
        platform: "google" as const,
        id: row.id,
        createdAt: row.submissionDateTime,
        campaignId: row.campaign?.split("/").at(-1) ?? null,
        contact: formContact(row.leadFormSubmissionFields.map((answer) => [answer.fieldType, answer.fieldValue])),
      })),
    );
    pageToken = page.next;
    if (leads.length > LIMITS.formLeadRows) {
      throw new SourceTooLargeError(`Google Ads returned more than ${LIMITS.formLeadRows} leads`);
    }
  } while (pageToken !== null);
  return leads;
}

export async function readFormLeads(
  deps: DirectDeps,
  input: { readonly clientId: string; readonly platform: AdPlatform; readonly since: Date },
): Promise<readonly FormLead[] | null> {
  const row = await directSource(deps.db, { clientId: input.clientId, source: SOURCE_OF_PLATFORM[input.platform] });
  if (row === null) return null;
  const access = await loadAccess(deps, row);
  const reading = { deps, since: input.since };
  switch (access.source) {
    case "facebook_marketing":
      return metaFormLeads(access, reading);
    case "google_ads":
      return googleFormLeads(access, reading);
    case "shopify":
      return null;
    default: {
      const unreachable: never = access;
      return unreachable;
    }
  }
}

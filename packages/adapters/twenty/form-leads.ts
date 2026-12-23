import { describeError, fullPhone, LEAD_FORM_NAMES, LIMITS, type FormLead } from "@citeladder/core";
import { z } from "zod";
import { EngineHttpError, requestJson } from "../kit/index.ts";
import { cursorPages, emailValue, ensureFields, PEOPLE_PAGE_SIZE, phoneValue, type TwentyConfig } from "./adapter.ts";
import {
  createdSchema,
  FORM_LEAD_FIELDS,
  formDealsResponseSchema,
  LEAD_FIELDS,
  peopleResponseSchema,
  type TwentyPerson,
} from "./schemas.ts";

export type FormLeadCounts = { readonly added: number; readonly known: number; readonly refused: number };

const HOUR_MS = 3_600_000;
const BAD_REQUEST = 400;
const SEARCH_DIGITS = 8;
const createdPersonSchema = z.object({ data: z.object({ createPerson: createdSchema }) });
const createdDealSchema = z.object({ data: z.object({ createOpportunity: createdSchema }) });

const refOf = (lead: FormLead) => `${lead.platform}:${lead.id}`;
const lastDigits = (phone: string) => phone.replaceAll(/\D/g, "").slice(-SEARCH_DIGITS);

function phoneOf(person: TwentyPerson): string | null {
  const number = person.phones?.primaryPhoneNumber ?? "";
  return fullPhone(number.startsWith("+") ? number : (phoneValue(person) ?? ""));
}

async function deals(cfg: TwentyConfig, conditions: readonly string[]) {
  const found: z.output<typeof formDealsResponseSchema>["data"]["opportunities"][number][] = [];
  const pages = cursorPages(async (cursor) => {
    const response = await requestJson(cfg.http, {
      method: "GET",
      path: "/rest/opportunities",
      query: [
        ["filter", conditions.join(",")],
        ["limit", String(PEOPLE_PAGE_SIZE)],
        ["depth", "0"],
        ...(cursor === null ? [] : [["starting_after", cursor] as const]),
      ],
      schema: formDealsResponseSchema,
    });
    return {
      rows: response.data.opportunities,
      next: response.pageInfo.hasNextPage ? response.pageInfo.endCursor : null,
    };
  });
  for await (const rows of pages) found.push(...rows);
  return found;
}

async function peopleWith(cfg: TwentyConfig, filter: string) {
  const response = await requestJson(cfg.http, {
    method: "GET",
    path: "/rest/people",
    query: [
      ["filter", filter],
      ["limit", String(PEOPLE_PAGE_SIZE)],
    ],
    schema: peopleResponseSchema,
  });
  return response.data.people;
}

async function knownPerson(cfg: TwentyConfig, { email, phone }: FormLead["contact"]): Promise<string | null> {
  if (email !== null) {
    const rows = await peopleWith(cfg, `emails.primaryEmail[ilike]:${JSON.stringify(email)}`);
    const match = rows.find((row) => emailValue(row)?.toLowerCase() === email);
    if (match !== undefined) return match.id;
  }
  if (phone === null) return null;
  const rows = await peopleWith(cfg, `phones.primaryPhoneNumber[like]:"%${lastDigits(phone)}"`);
  return rows.find((row) => phoneOf(row) === phone)?.id ?? null;
}

async function addPerson(cfg: TwentyConfig, lead: FormLead): Promise<string> {
  const { firstName, lastName, email, phone } = lead.contact;
  const create = (withPhone: boolean) =>
    requestJson(cfg.http, {
      method: "POST",
      path: "/rest/people",
      body: {
        name: { firstName, lastName },
        ...(email === null ? {} : { emails: { primaryEmail: email } }),
        ...(phone === null || !withPhone ? {} : { phones: { primaryPhoneNumber: phone } }),
      },
      once: true,
      schema: createdPersonSchema,
    });
  try {
    return (await create(true)).data.createPerson.id;
  } catch (error) {
    if (!(error instanceof EngineHttpError) || !error.body.includes("INVALID_PHONE")) throw error;
    return (await create(false)).data.createPerson.id;
  }
}

async function addLead(cfg: TwentyConfig, lead: FormLead): Promise<"added" | "known"> {
  const { contact } = lead;
  const reachable = contact.email !== null || contact.phone !== null;
  const existing = reachable ? await knownPerson(cfg, contact) : null;
  if (existing !== null) {
    const from = new Date(lead.createdAt.getTime() - LIMITS.formLeadOverlapHours * HOUR_MS).toISOString();
    const recent = await deals(cfg, [`pointOfContactId[eq]:"${existing}"`, `createdAt[gte]:"${from}"`]);
    if (recent.length > 0) return "known";
  }
  const personId = existing ?? (reachable ? await addPerson(cfg, lead) : null);
  const name = `${contact.firstName} ${contact.lastName}`.trim();
  await requestJson(cfg.http, {
    method: "POST",
    path: "/rest/opportunities",
    body: {
      name: name === "" ? LEAD_FORM_NAMES[lead.platform] : name,
      createdAt: lead.createdAt.toISOString(),
      leadSource: LEAD_FORM_NAMES[lead.platform],
      adLeadId: refOf(lead),
      ...(lead.campaignId === null ? {} : { adCampaignId: lead.campaignId }),
      ...(personId === null ? {} : { pointOfContactId: personId }),
    },
    once: true,
    schema: createdDealSchema,
  });
  return "added";
}

export async function addFormLeads(cfg: TwentyConfig, leads: readonly FormLead[]): Promise<FormLeadCounts> {
  const inOrder = leads.toSorted((left, right) => left.createdAt.getTime() - right.createdAt.getTime());
  const [oldest] = inOrder;
  if (oldest === undefined) return { added: 0, known: 0, refused: 0 };
  await ensureFields(cfg, { object: "opportunity", fields: [...LEAD_FIELDS, ...FORM_LEAD_FIELDS] });
  const since = `createdAt[gte]:"${oldest.createdAt.toISOString()}"`;
  const [kept, deleted] = await Promise.all([deals(cfg, [since]), deals(cfg, [since, "deletedAt[is]:NOT_NULL"])]);
  const seen = new Set([...kept, ...deleted].map((deal) => deal.adLeadId));
  const counts = { added: 0, known: 0, refused: 0 };
  for (const lead of inOrder) {
    if (seen.has(refOf(lead))) {
      counts.known += 1;
      continue;
    }
    seen.add(refOf(lead));
    try {
      counts[await addLead(cfg, lead)] += 1;
    } catch (error) {
      if (!(error instanceof EngineHttpError) || error.status !== BAD_REQUEST) throw error;
      counts.refused += 1;
      cfg.http.logger.warn("twenty refused a form lead", { lead: refOf(lead), error: describeError(error) });
    }
  }
  return counts;
}

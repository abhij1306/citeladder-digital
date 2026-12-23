import { clientEnvName, LIMITS } from "@citeladder/core";
import { z } from "zod";
import {
  blankToNull,
  engineHttp,
  health,
  parseBaseUrl,
  requestJson,
  type Adapter,
  type EngineHttp,
  type HttpSettings,
  type WriteResult,
} from "../kit/index.ts";
import { inSegment, sameFilter, segmentRule, type SegmentFilter, type SegmentRule } from "./filters.ts";
import {
  CONSENT_FIELDS,
  createdSchema,
  objectSchema,
  objectsResponseSchema,
  peopleResponseSchema,
  SUPPORTED_OPERANDS,
  updatePersonResponseSchema,
  viewsResponseSchema,
  type TwentyField,
  type TwentyObject,
  type TwentyPerson,
  type TwentyView,
} from "./schemas.ts";

export type TwentyConfig = {
  readonly http: EngineHttp;
  readonly contactKey: (emailOrPhone: string) => string;
};

export type ContactRecord = {
  readonly kind: "contact";
  readonly contactKey: string;
  readonly emailOptIn: boolean;
  readonly waOptIn: boolean;
  readonly consentAt: string | null;
  readonly consentSource: string | null;
  readonly segments: readonly string[];
};

export type SegmentRecord = {
  readonly kind: "segment";
  readonly segmentId: string;
  readonly name: string;
  readonly rule: SegmentRule;
  readonly size: number | null;
};

export type CrmRecord = ContactRecord | SegmentRecord;

export const PEOPLE_PAGE_SIZE = 200;
export const VIEWS_PAGE_SIZE = 200;
export const SEGMENT_VIEW_PREFIX = "Segment: ";

export function twentyHttpFromEnv(
  env: NodeJS.ProcessEnv,
  input: { readonly clientSlug: string; readonly settings: HttpSettings },
): EngineHttp | null {
  const baseUrl = blankToNull(env["TWENTY_BASE_URL"]);
  const key = blankToNull(env[clientEnvName({ prefix: "TWENTY_API_KEY", clientSlug: input.clientSlug })]);
  if (baseUrl === null || key === null) return null;
  return engineHttp(
    {
      engine: "twenty",
      baseUrl: parseBaseUrl("TWENTY_BASE_URL", baseUrl),
      headers: { authorization: `Bearer ${key}` },
    },
    input.settings,
  );
}

export function segmentSlug(name: string): string {
  return name
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((part) => part !== "")
    .join("_");
}

export async function* cursorPages<T>(
  fetchPage: (cursor: string | null) => Promise<{ rows: readonly T[]; next: string | null }>,
): AsyncGenerator<readonly T[]> {
  let cursor: string | null = null;
  for (let page = 0; page < LIMITS.engineListPages; page += 1) {
    const { rows, next } = await fetchPage(cursor);
    if (rows.length > 0) yield rows;
    if (next === null) return;
    cursor = next;
  }
  throw new Error(`Twenty returned more than ${LIMITS.engineListPages} pages`);
}

async function objectNamed(cfg: TwentyConfig, name: string): Promise<TwentyObject> {
  const listed = await requestJson(cfg.http, {
    method: "GET",
    path: "/rest/metadata/objects",
    schema: objectsResponseSchema,
  });
  const found = listed.data.find((object) => object.nameSingular === name);
  if (found === undefined) throw new Error(`Twenty workspace has no ${name} object`);
  return requestJson(cfg.http, { method: "GET", path: `/rest/metadata/objects/${found.id}`, schema: objectSchema });
}

type WantedFields = {
  readonly object: "person" | "opportunity";
  readonly fields: readonly { readonly name: string; readonly label: string; readonly type: string }[];
};

export async function ensureFields(cfg: TwentyConfig, wanted: WantedFields): Promise<TwentyObject> {
  const object = await objectNamed(cfg, wanted.object);
  const present = new Set(object.fields.map((field) => field.name));
  const missing = wanted.fields.filter((field) => !present.has(field.name));
  const created = await Promise.all(
    missing.map((field) =>
      requestJson(cfg.http, {
        method: "POST",
        path: "/rest/metadata/fields",
        body: { objectMetadataId: object.id, ...field, isNullable: true },
        idempotencyKey: `${wanted.object}-field:${field.name}`,
        schema: createdSchema.extend({ name: z.string(), type: z.string() }),
      }),
    ),
  );
  if (created.length > 0) {
    cfg.http.logger.info("twenty fields created", { object: wanted.object, count: created.length });
  }
  return { ...object, fields: [...object.fields, ...created] };
}

export function ensureConsentFields(cfg: TwentyConfig): Promise<TwentyObject> {
  return ensureFields(cfg, { object: "person", fields: CONSENT_FIELDS });
}

async function segmentViews(cfg: TwentyConfig, personId: string): Promise<TwentyView[]> {
  const fetchPage = async (cursor: string | null) => {
    const response = await requestJson(cfg.http, {
      method: "GET",
      path: "/rest/metadata/views",
      query: [["limit", String(VIEWS_PAGE_SIZE)], ...(cursor === null ? [] : [["starting_after", cursor] as const])],
      schema: viewsResponseSchema,
    });
    return { rows: response.data, next: response.pageInfo.hasNextPage ? response.pageInfo.endCursor : null };
  };
  const views: TwentyView[] = [];
  for await (const rows of cursorPages(fetchPage)) {
    views.push(
      ...rows.filter(
        (view) =>
          view.objectMetadataId === personId && view.type === "TABLE" && view.name.startsWith(SEGMENT_VIEW_PREFIX),
      ),
    );
  }
  return views;
}

type Segment = {
  readonly segmentId: string;
  readonly name: string;
  readonly view: TwentyView;
  readonly rule: SegmentRule;
};

function segmentsOf(views: readonly TwentyView[], fields: ReadonlyMap<string, TwentyField>): Segment[] {
  const seen = new Set<string>();
  return views.flatMap((view) => {
    const name = view.name.slice(SEGMENT_VIEW_PREFIX.length).trim();
    const segmentId = segmentSlug(name);
    if (segmentId === "" || seen.has(segmentId)) return [];
    seen.add(segmentId);
    return [{ segmentId, name, view, rule: segmentRule(view, fields) }];
  });
}

export function phoneValue(person: TwentyPerson): string | null {
  const number = person.phones?.primaryPhoneNumber ?? null;
  if (number === null || !/\d/.test(number)) return null;
  return `${person.phones?.primaryPhoneCallingCode ?? ""}${number}`;
}

export function emailValue(person: TwentyPerson): string | null {
  const email = person.emails?.primaryEmail ?? null;
  return email !== null && email.includes("@") ? email : null;
}

function consentOf(person: TwentyPerson) {
  const consentAt = person.consentAt ?? null;
  const consentSource = blankToNull(person.consentSource ?? undefined);
  const stored = consentAt !== null && consentSource !== null;
  return {
    emailOptIn: stored && person.emailOptIn === true && emailValue(person) !== null,
    waOptIn: stored && person.whatsappOptIn === true && phoneValue(person) !== null,
    consentAt: stored ? consentAt : null,
    consentSource: stored ? consentSource : null,
  };
}

async function* people(cfg: TwentyConfig): AsyncGenerator<readonly TwentyPerson[]> {
  yield* cursorPages(async (cursor) => {
    const response = await requestJson(cfg.http, {
      method: "GET",
      path: "/rest/people",
      query: [["limit", String(PEOPLE_PAGE_SIZE)], ...(cursor === null ? [] : [["starting_after", cursor] as const])],
      schema: peopleResponseSchema,
    });
    return { rows: response.data.people, next: response.pageInfo.hasNextPage ? response.pageInfo.endCursor : null };
  });
}

async function* pull(cfg: TwentyConfig): AsyncGenerator<CrmRecord> {
  const person = await ensureConsentFields(cfg);
  const fields = new Map(person.fields.map((field) => [field.id, field]));
  const segments = segmentsOf(await segmentViews(cfg, person.id), fields);
  const sizes = new Map(segments.map((segment) => [segment.segmentId, 0]));
  let skipped = 0;
  for await (const rows of people(cfg)) {
    for (const row of rows) {
      const value = emailValue(row) ?? phoneValue(row);
      if (value === null) {
        skipped += 1;
        continue;
      }
      const member = segments.filter((segment) => inSegment(row, segment.rule)).map((segment) => segment.segmentId);
      for (const id of member) sizes.set(id, (sizes.get(id) ?? 0) + 1);
      yield { kind: "contact", contactKey: cfg.contactKey(value), ...consentOf(row), segments: member };
    }
  }
  if (skipped > 0) cfg.http.logger.info("twenty people without email or phone skipped", { count: skipped });
  for (const segment of segments) {
    const size = segment.rule.kind === "filters" ? (sizes.get(segment.segmentId) ?? 0) : null;
    if (segment.rule.kind === "unsupported") {
      cfg.http.logger.warn("twenty segment rule not supported", {
        segmentId: segment.segmentId,
        reason: segment.rule.reason,
      });
    }
    yield { kind: "segment", segmentId: segment.segmentId, name: segment.name, rule: segment.rule, size };
  }
}

export const segmentFilterSchema = z.object({
  field: z.string().min(1),
  subField: z.string().min(1).nullable().default(null),
  operand: z.enum(SUPPORTED_OPERANDS),
  value: z.string(),
});

export const createSegmentSchema = z.object({
  name: z.string().trim().min(1).max(LIMITS.segmentNameChars),
  filters: z.array(segmentFilterSchema).min(1).max(LIMITS.segmentFilters),
  idempotencyKey: z.string().min(1),
});
export type CreateSegment = z.input<typeof createSegmentSchema>;

function missingFilters(current: SegmentRule, wanted: readonly SegmentFilter[]): SegmentFilter[] | null {
  if (current.kind !== "filters") return null;
  if (!current.filters.every((filter) => wanted.some((want) => sameFilter(want, filter)))) return null;
  return wanted.filter((want) => !current.filters.some((filter) => sameFilter(want, filter)));
}

export async function createSegment(cfg: TwentyConfig, input: CreateSegment): Promise<WriteResult> {
  const { name, filters, idempotencyKey } = createSegmentSchema.parse(input);
  const segmentId = segmentSlug(name);
  if (segmentId === "") return { kind: "refused", note: "segment name has no letters or digits" };
  const person = await ensureConsentFields(cfg);
  const byName = new Map(person.fields.map((field) => [field.name, field]));
  const unknown = filters.find((filter) => !byName.has(filter.field));
  if (unknown !== undefined) return { kind: "refused", note: `Twenty people have no field ${unknown.field}` };
  const fields = new Map(person.fields.map((field) => [field.id, field]));
  const existing = segmentsOf(await segmentViews(cfg, person.id), fields).find(
    (segment) => segment.segmentId === segmentId,
  );
  const current: SegmentRule | undefined =
    existing?.view.viewFilters.length === 0 ? { kind: "filters", filters: [] } : existing?.rule;
  const missing = current === undefined ? filters : missingFilters(current, filters);
  if (missing === null) return { kind: "drifted", note: `segment ${segmentId} already exists with other filters` };
  if (missing.length === 0) return { kind: "unchanged", ref: segmentId };
  const viewId =
    existing?.view.id ??
    (
      await requestJson(cfg.http, {
        method: "POST",
        path: "/rest/metadata/views",
        body: { name: `${SEGMENT_VIEW_PREFIX}${name}`, objectMetadataId: person.id, type: "TABLE", icon: "IconUsers" },
        idempotencyKey,
        once: true,
        schema: createdSchema,
      })
    ).id;
  await missing.reduce<Promise<unknown>>(
    (previous, filter, index) =>
      previous.then(() =>
        requestJson(cfg.http, {
          method: "POST",
          path: "/rest/metadata/viewFilters",
          body: {
            viewId,
            fieldMetadataId: byName.get(filter.field)?.id,
            operand: filter.operand,
            value: filter.value,
            subFieldName: filter.subField,
          },
          idempotencyKey: `${idempotencyKey}:${index}`,
          schema: createdSchema,
        }),
      ),
    Promise.resolve(),
  );
  return { kind: "applied", ref: segmentId };
}

const consentSourceSchema = z.string().trim().min(1).max(LIMITS.consentSourceChars);

export const updateConsentSchema = z.object({
  match: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("email"), email: z.email() }),
    z.object({ kind: z.literal("phone"), phone: z.string().regex(/^\+?\d[\d\s-]{6,}$/) }),
  ]),
  channel: z.enum(["email", "whatsapp"]),
  optIn: z.boolean(),
  source: consentSourceSchema,
  at: z.date(),
  idempotencyKey: z.string().min(1),
});
export type UpdateConsent = z.infer<typeof updateConsentSchema>;

function digits(value: string): string {
  return value.replaceAll(/\D/g, "");
}

async function matchingPeople(cfg: TwentyConfig, match: UpdateConsent["match"]): Promise<TwentyPerson[]> {
  const national = digits(match.kind === "phone" ? match.phone : "").slice(-10);
  const filter =
    match.kind === "email"
      ? `emails.primaryEmail[ilike]:"${match.email}"`
      : `phones.primaryPhoneNumber[like]:"%${national}"`;
  const response = await requestJson(cfg.http, {
    method: "GET",
    path: "/rest/people",
    query: [
      ["filter", filter],
      ["limit", String(PEOPLE_PAGE_SIZE)],
    ],
    schema: peopleResponseSchema,
  });
  if (match.kind === "email") {
    return response.data.people.filter((row) => emailValue(row)?.toLowerCase() === match.email.toLowerCase());
  }
  return response.data.people.filter((row) => digits(phoneValue(row) ?? "").slice(-10) === national);
}

const OPT_IN_FIELD = { email: "emailOptIn", whatsapp: "whatsappOptIn" } as const;

export async function updateConsent(cfg: TwentyConfig, input: UpdateConsent): Promise<WriteResult> {
  const change = updateConsentSchema.parse(input);
  await ensureConsentFields(cfg);
  const found = await matchingPeople(cfg, change.match);
  if (found.length === 0) return { kind: "refused", note: `no Twenty person matches that ${change.match.kind}` };
  const field = OPT_IN_FIELD[change.channel];
  const newer = found.find((row) => Date.parse(row.consentAt ?? "") > change.at.getTime());
  if (newer !== undefined) return { kind: "drifted", note: `person ${newer.id} has a newer consent change` };
  const stale = found.filter(
    (row) =>
      row[field] !== change.optIn ||
      (row.consentAt ?? null) === null ||
      blankToNull(row.consentSource ?? undefined) === null,
  );
  const ref = found.map((row) => row.id).join(",");
  if (stale.length === 0) return { kind: "unchanged", ref };
  await Promise.all(
    stale.map((row) =>
      requestJson(cfg.http, {
        method: "PATCH",
        path: `/rest/people/${row.id}`,
        body: { [field]: change.optIn, consentAt: change.at.toISOString(), consentSource: change.source },
        idempotencyKey: `${change.idempotencyKey}:${row.id}`,
        schema: updatePersonResponseSchema,
      }),
    ),
  );
  return { kind: "applied", ref };
}

export const twenty: Adapter<TwentyConfig, CrmRecord> = {
  kind: "twenty",
  health: (cfg) =>
    health(cfg.http, async () => {
      await requestJson(cfg.http, {
        method: "GET",
        path: "/rest/people",
        query: [["limit", "1"]],
        schema: peopleResponseSchema,
      });
      return "twenty healthy";
    }),
  pull: (cfg) => pull(cfg),
};

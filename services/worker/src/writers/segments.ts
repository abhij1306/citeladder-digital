import { inSegment, segmentFilterSchema, type SegmentRule } from "@citeladder/adapters/twenty";
import { LIMITS } from "@citeladder/core";
import { cleanObject, type Database } from "@citeladder/db";
import { sql } from "drizzle-orm";
import { z } from "zod";

export const WAREHOUSE_FIELDS = [
  "emailOptIn",
  "whatsappOptIn",
  "city",
  "ordersCount",
  "spentPaise",
  "lastOrderAt",
  "consentAt",
  "consentSource",
] as const;
const warehouseFields: ReadonlySet<string> = new Set(WAREHOUSE_FIELDS);

export const NO_EVALUABLE_RULE = "no segment rule uses only warehouse contact fields";

const ruleSchema = z.object({
  kind: z.literal("filters"),
  filters: z.array(segmentFilterSchema).min(1).max(LIMITS.segmentFilters),
});

const segmentRowSchema = z.object({ segment_id: z.string(), rule: z.unknown() });

const contactRowSchema = z.object({
  contact_key: z.string(),
  email_opt_in: z.boolean(),
  wa_opt_in: z.boolean(),
  city: z.string().nullable(),
  orders_count: z.coerce.number(),
  spent_paise: z.coerce.number(),
  last_order_at: z.coerce.date().nullable(),
  consent_at: z.coerce.date().nullable(),
  consent_source: z.string().nullable(),
  segments: z.array(z.string()),
});
type ContactRow = z.infer<typeof contactRowSchema>;

export type EvaluableSegment = { readonly segmentId: string; readonly rule: SegmentRule };

export function evaluableSegment(row: { readonly segmentId: string; readonly rule: unknown }): EvaluableSegment | null {
  const parsed = ruleSchema.safeParse(row.rule);
  if (!parsed.success) return null;
  const usable = parsed.data.filters.every((filter) => filter.subField === null && warehouseFields.has(filter.field));
  return usable ? { segmentId: row.segmentId, rule: parsed.data } : null;
}

function contactRecord(row: ContactRow): Readonly<Record<string, unknown>> {
  return {
    emailOptIn: row.email_opt_in,
    whatsappOptIn: row.wa_opt_in,
    city: row.city,
    ordersCount: row.orders_count,
    spentPaise: row.spent_paise,
    lastOrderAt: row.last_order_at?.toISOString() ?? null,
    consentAt: row.consent_at?.toISOString() ?? null,
    consentSource: row.consent_source,
  };
}

export function membership(row: ContactRow, segments: readonly EvaluableSegment[]): string[] {
  const owned = new Set(segments.map((segment) => segment.segmentId));
  const record = contactRecord(row);
  const kept = row.segments.filter((segmentId) => !owned.has(segmentId));
  const matched = segments.filter((segment) => inSegment(record, segment.rule)).map((segment) => segment.segmentId);
  return [...new Set([...kept, ...matched])].toSorted((left, right) => left.localeCompare(right));
}

type Reach = { size: number; email: number; whatsapp: number };

function sameMembers(left: readonly string[], right: readonly string[]): boolean {
  const stored = new Set(right);
  return left.length === stored.size && left.every((value) => stored.has(value));
}

async function contactBatch(db: Database, input: { readonly clientId: string; readonly after: string }) {
  const rows = await db.execute(sql`
    select contact_key, email_opt_in, wa_opt_in, city, orders_count, spent_paise, last_order_at,
           consent_at, consent_source, segments
    from ${cleanObject(input.clientId, "contacts")}
    where contact_key > ${input.after}
    order by contact_key
    limit ${LIMITS.segmentMembershipBatch}`);
  return rows.map((row) => contactRowSchema.parse(row));
}

async function writeMembers(
  db: Database,
  input: {
    readonly clientId: string;
    readonly owned: readonly string[];
    readonly changes: readonly { contact_key: string; matched: string[] }[];
  },
): Promise<void> {
  if (input.changes.length === 0) return;
  await db.execute(sql`
    with v as materialized (
      select * from jsonb_to_recordset(${JSON.stringify(input.changes)}::jsonb) as r(contact_key text, matched text[])
    ),
    locked as (
      select c.contact_key, v.matched from ${cleanObject(input.clientId, "contacts")} as c
      join v on v.contact_key = c.contact_key
      order by c.contact_key
      for no key update of c
    )
    update ${cleanObject(input.clientId, "contacts")} as c
    set segments = array(
      select distinct segment_id from unnest(c.segments || locked.matched) as segment_id
      where segment_id = any(locked.matched)
         or segment_id not in (select jsonb_array_elements_text(${JSON.stringify(input.owned)}::jsonb))
      order by segment_id)
    from locked
    where c.contact_key = locked.contact_key`);
}

export async function updateSegmentMembership(
  db: Database,
  input: { readonly clientId: string; readonly segmentIds?: readonly string[] },
): Promise<Readonly<Record<string, number | string>>> {
  const rows = (await db.execute(sql`select segment_id, rule from ${cleanObject(input.clientId, "segments")}`)).map(
    (row) => segmentRowSchema.parse(row),
  );
  const wanted = input.segmentIds === undefined ? null : new Set(input.segmentIds);
  const segments = rows
    .filter((row) => wanted === null || wanted.has(row.segment_id))
    .flatMap((row) => evaluableSegment({ segmentId: row.segment_id, rule: row.rule }) ?? []);
  if (segments.length === 0) return { skipped: NO_EVALUABLE_RULE };
  const reach = new Map<string, Reach>(
    segments.map((segment) => [segment.segmentId, { size: 0, email: 0, whatsapp: 0 }]),
  );
  const tally = (row: ContactRow, members: readonly string[]) => {
    for (const segmentId of members) {
      const counts = reach.get(segmentId);
      if (counts === undefined) continue;
      counts.size += 1;
      if (row.email_opt_in) counts.email += 1;
      if (row.wa_opt_in) counts.whatsapp += 1;
    }
  };
  const owned = new Set(segments.map((segment) => segment.segmentId));
  const step = async (after: string, done: { contacts: number; changed: number }): Promise<typeof done> => {
    const batch = await contactBatch(db, { clientId: input.clientId, after });
    const last = batch.at(-1);
    if (last === undefined) return done;
    const changes = batch.flatMap((row) => {
      const next = membership(row, segments);
      tally(row, next);
      if (sameMembers(next, row.segments)) return [];
      return [{ contact_key: row.contact_key, matched: next.filter((segmentId) => owned.has(segmentId)) }];
    });
    await writeMembers(db, { clientId: input.clientId, owned: [...owned], changes });
    return step(last.contact_key, { contacts: done.contacts + batch.length, changed: done.changed + changes.length });
  };
  const { contacts, changed } = await step("", { contacts: 0, changed: 0 });
  const sizes = [...reach].map(([segment_id, counts]) => ({ segment_id, ...counts }));
  await db.execute(sql`
    update ${cleanObject(input.clientId, "segments")} as s
    set size = v.size, email_reachable = v.email, wa_reachable = v.whatsapp
    from jsonb_to_recordset(${JSON.stringify(sizes)}::jsonb) as v(segment_id text, size int, email int, whatsapp int)
    where s.segment_id = v.segment_id`);
  return { segments: segments.length, contacts, changed };
}

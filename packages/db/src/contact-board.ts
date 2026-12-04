import { LIMITS } from "@citeladder/core";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { cleanSchemaName } from "./clean.ts";
import type { Database } from "./connection.ts";

const count = z.coerce.number().int().nonnegative();

const totalsSchema = z
  .object({ contacts: count, email: count, whatsapp: count, repeat: count })
  .transform((row) => ({
    contacts: row.contacts,
    emailOptIn: row.email,
    waOptIn: row.whatsapp,
    repeatBuyers: row.repeat,
  }));
export type ContactTotals = z.output<typeof totalsSchema>;

const segmentSchema = z
  .object({
    segment_id: z.string(),
    name: z.string(),
    size: count.nullable(),
    email_reachable: count.nullable(),
    wa_reachable: count.nullable(),
    ad_audience_ref: z.string().nullable(),
    flows: z.array(z.string()),
  })
  .transform((row) => ({
    segmentId: row.segment_id,
    name: row.name,
    size: row.size,
    emailReachable: row.email_reachable,
    waReachable: row.wa_reachable,
    adAudienceRef: row.ad_audience_ref,
    flows: row.flows,
  }));
export type SegmentSummary = z.output<typeof segmentSchema>;

const contactSchema = z
  .object({
    contact_key: z.string(),
    city: z.string().nullable(),
    orders_count: count,
    spent_paise: count,
    last_order_at: z.coerce.date().nullable(),
    email_opt_in: z.boolean(),
    wa_opt_in: z.boolean(),
    segments: z.array(z.string()),
  })
  .transform((row) => ({
    contactKey: row.contact_key,
    city: row.city,
    ordersCount: row.orders_count,
    spentPaise: row.spent_paise,
    lastOrderAt: row.last_order_at,
    emailOptIn: row.email_opt_in,
    waOptIn: row.wa_opt_in,
    segments: row.segments,
  }));
export type ContactRow = z.output<typeof contactSchema>;

export type ContactBoard = {
  readonly totals: ContactTotals;
  readonly segments: readonly SegmentSummary[];
  readonly contacts: readonly ContactRow[];
};

export async function contactBoard(db: Database, clientId: string): Promise<ContactBoard> {
  const schema = sql.identifier(cleanSchemaName(clientId));
  const [totals, segments, contacts] = await Promise.all([
    db.execute(sql`select count(*) as contacts,
      count(*) filter (where email_opt_in) as email,
      count(*) filter (where wa_opt_in) as whatsapp,
      count(*) filter (where orders_count >= 2) as repeat
      from ${schema}.contacts`),
    db.execute(sql`select * from ${schema}.v_segment_summary limit ${LIMITS.segmentRows}`),
    db.execute(sql`select contact_key, city, orders_count, spent_paise, last_order_at, email_opt_in, wa_opt_in, segments
      from ${schema}.contacts
      order by last_order_at desc nulls last, contact_key
      limit ${LIMITS.contactRows}`),
  ]);
  return {
    totals: totalsSchema.parse(totals[0]),
    segments: segments.map((row) => segmentSchema.parse(row)),
    contacts: contacts.map((row) => contactSchema.parse(row)),
  };
}

export type NewSegmentRow = { readonly segmentId: string; readonly name: string; readonly rule: unknown };

export async function recordSegment(db: Database, input: { clientId: string; segment: NewSegmentRow }): Promise<void> {
  const schema = sql.identifier(cleanSchemaName(input.clientId));
  const { segmentId, name, rule } = input.segment;
  await db.execute(sql`insert into ${schema}.segments (segment_id, name, rule)
    values (${segmentId}, ${name}, ${JSON.stringify(rule)}::jsonb)
    on conflict (segment_id) do update set name = excluded.name, rule = excluded.rule`);
}

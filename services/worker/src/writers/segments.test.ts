import { recordSegment } from "@citeladder/db";
import { testDatabaseUrl } from "@citeladder/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runJob } from "../jobs.ts";
import { createDemoClient, demoDeps, runInline, type DemoClient } from "../test-support.ts";
import { evaluableSegment, membership, NO_EVALUABLE_RULE, updateSegmentMembership } from "./segments.ts";

const adminUrl = testDatabaseUrl();

const filters = (field: string, operand: string, value: string) => ({
  kind: "filters",
  filters: [{ field, subField: null, operand, value }],
});

const CONTACT = {
  contact_key: "a".repeat(64),
  email_opt_in: true,
  wa_opt_in: false,
  city: "Pune",
  orders_count: 3,
  spent_paise: 450_000,
  last_order_at: new Date("2026-11-20T10:00:00Z"),
  consent_at: null,
  consent_source: null,
  segments: ["twenty_view", "old_city"],
};

describe("segment rules over warehouse contacts", () => {
  it("evaluates only rules whose fields the warehouse holds", () => {
    expect(evaluableSegment({ segmentId: "s", rule: filters("city", "IS", "Pune") })).not.toBeNull();
    expect(evaluableSegment({ segmentId: "s", rule: filters("jobTitle", "IS", "CTO") })).toBeNull();
    expect(evaluableSegment({ segmentId: "s", rule: {} })).toBeNull();
    expect(evaluableSegment({ segmentId: "s", rule: { kind: "unsupported", reason: "filter groups" } })).toBeNull();
  });

  it("replaces the members of evaluated segments and keeps engine segments", () => {
    const segments = [
      { segmentId: "old_city", rule: filters("city", "IS", "Delhi") },
      { segmentId: "pune", rule: filters("city", "IS", "pune") },
      { segmentId: "repeat", rule: filters("ordersCount", "GREATER_THAN_OR_EQUAL", "2") },
      { segmentId: "email", rule: filters("emailOptIn", "IS", "true") },
      { segmentId: "recent", rule: filters("lastOrderAt", "IS_AFTER", "2026-11-01T00:00:00Z") },
    ].flatMap((row) => evaluableSegment(row) ?? []);
    expect(membership(CONTACT, segments)).toEqual(["email", "pune", "recent", "repeat", "twenty_view"]);
  });
});

describe.skipIf(adminUrl === undefined)("update_segments writer", () => {
  let demo: DemoClient;
  let city: string;
  let cityContacts: number;

  beforeAll(async () => {
    demo = await createDemoClient(adminUrl ?? "");
    await runInline(demo, { names: ["ingest_shopify"] });
    const sql = demo.database.db.$client;
    const [top] = await sql<{ city: string; contacts: number }[]>`
      select city, count(*)::int as contacts from ${sql(`c_${demo.clientId}`)}.contacts
      where city is not null group by city order by count(*) desc, city limit 1`;
    city = top?.city ?? "";
    cityContacts = top?.contacts ?? 0;
  });

  afterAll(() => demo.database.close());

  it("skips when no segment rule uses warehouse fields", async () => {
    expect(await updateSegmentMembership(demo.database.db, { clientId: demo.clientId })).toEqual({
      skipped: NO_EVALUABLE_RULE,
    });
  });

  it("fills contacts.segments and the segment counts from the rules, idempotently", async () => {
    const db = demo.database.db;
    const sql = db.$client;
    const schema = sql(`c_${demo.clientId}`);
    await recordSegment(db, {
      clientId: demo.clientId,
      segment: { segmentId: "in_city", name: city, rule: filters("city", "IS", city) },
    });
    await recordSegment(db, {
      clientId: demo.clientId,
      segment: { segmentId: "twenty_only", name: "CTOs", rule: filters("jobTitle", "IS", "CTO") },
    });
    const deps = { ...demoDeps(demo), enqueue: () => Promise.resolve(), followUp: () => Promise.resolve() };
    const run = () =>
      runJob(deps, {
        name: "update_segments",
        id: "segments-test",
        payload: { clientId: demo.clientId },
        retried: false,
      });
    const first = await run();
    expect(first).toMatchObject({ segments: 1, changed: cityContacts });
    expect(await run()).toMatchObject({ segments: 1, changed: 0 });
    const [members] = await sql<{ members: number; email: number; whatsapp: number }[]>`
      select count(*)::int as members, count(*) filter (where email_opt_in)::int as email,
             count(*) filter (where wa_opt_in)::int as whatsapp
      from ${schema}.contacts where 'in_city' = any(segments)`;
    expect(members?.members).toBe(cityContacts);
    const segmentRows = await sql<
      { segment_id: string; size: number | null; email_reachable: number | null; wa_reachable: number | null }[]
    >`
      select segment_id, size, email_reachable, wa_reachable from ${schema}.segments
      where segment_id in ('in_city', 'twenty_only') order by segment_id`;
    expect(segmentRows).toEqual([
      { segment_id: "in_city", size: cityContacts, email_reachable: members?.email, wa_reachable: members?.whatsapp },
      { segment_id: "twenty_only", size: null, email_reachable: null, wa_reachable: null },
    ]);
  });

  it("re-evaluates one changed rule and drops contacts that left it", async () => {
    const db = demo.database.db;
    const sql = db.$client;
    await recordSegment(db, {
      clientId: demo.clientId,
      segment: { segmentId: "in_city", name: "Nowhere", rule: filters("city", "IS", "Nowhere") },
    });
    expect(await updateSegmentMembership(db, { clientId: demo.clientId, segmentIds: ["in_city"] })).toMatchObject({
      segments: 1,
      changed: cityContacts,
    });
    const [left] = await sql<{ members: number }[]>`
      select count(*)::int as members from ${sql(`c_${demo.clientId}`)}.contacts where 'in_city' = any(segments)`;
    expect(left?.members).toBe(0);
  });
});

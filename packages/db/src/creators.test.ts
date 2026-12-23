import { LIMITS, type BookingTerms, type DeliverableChange } from "@citeladder/core";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "./ad-drafts.ts";
import { createClient } from "./clients.ts";
import {
  addDeliverable,
  archiveCreator,
  bookCreator,
  changeBooking,
  changeDeliverable,
  createCreator,
  createCreatorCampaign,
  creatorBoard,
  creatorSales,
  revealCreatorContact,
  setCreatorContact,
  submitDeliverableFile,
  takesFile,
  type Saved,
} from "./creators.ts";
import { creators } from "./creator-schema.ts";
import { users } from "./schema.ts";
import { secretBox } from "./secrets.ts";
import { createTestDatabase, pgErrorCode, testDatabaseUrl, type TestDatabase } from "./test-database.ts";

const adminUrl = testDatabaseUrl();
const actor: Actor = { id: "6b0d6c1e-9b1f-4c55-8f3e-2a8d4f1c7e93", email: "marketer@example.com" };
const box = secretBox("test-only-creator-contact-key");
const terms: BookingTerms = { fee_paise: 2_500_000, product_cost_paise: 150_000, coupon_code: null, payment: "agreed" };
const TODAY = "2026-12-04";

function idOf(saved: Saved): string {
  if (saved.kind !== "saved") throw new Error(`expected a saved row, got ${saved.kind}`);
  return saved.id;
}

describe.skipIf(adminUrl === undefined)("creator campaigns", () => {
  let database: TestDatabase;
  let clientA: string;
  let clientB: string;
  const scope = (clientId: string) => ({ clientId, timeZone: "Asia/Kolkata", today: TODAY });
  const by = (clientId: string) => ({ clientId, actor });

  const creator = async (clientId: string, handle: string) =>
    idOf(
      await createCreator(database.db, {
        ...by(clientId),
        creator: { name: `Creator ${handle}`, platform: "instagram", handle, followers: 48_000, niche: null },
      }),
    );
  const campaign = async (clientId: string, name: string) =>
    idOf(
      await createCreatorCampaign(database.db, {
        ...by(clientId),
        campaign: {
          name,
          kind: "influencer",
          brief: "Show the quilt on a real bed.",
          product_id: null,
          starts_on: "2026-11-10",
          ends_on: "2026-11-30",
        },
      }),
    );
  const deliverable = async (clientId: string, bookingId: string) =>
    idOf(
      await addDeliverable(database.db, {
        ...by(clientId),
        bookingId,
        deliverable: { kind: "reel", due_on: "2026-11-20" },
      }),
    );

  beforeAll(async () => {
    database = await createTestDatabase(adminUrl ?? "");
    clientA = `${database.prefix}_a`;
    clientB = `${database.prefix}_b`;
    for (const slug of [clientA, clientB]) {
      await createClient(database.db, { client: { slug, name: slug }, actor: "test" });
    }
    await database.db.insert(users).values({ id: actor.id, email: actor.email, name: "Marketer", role: "marketer" });
  });

  afterAll(() => database.close());

  it("keeps one creator per handle and platform, whatever the case", async () => {
    await creator(clientA, "Handle.One");
    const again = await createCreator(database.db, {
      ...by(clientA),
      creator: { name: "Same", platform: "instagram", handle: "handle.one", followers: null, niche: null },
    });
    expect(again).toEqual({ kind: "duplicate", constraint: "creators_client_handle" });
    expect(await creator(clientB, "Handle.One")).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("refuses a creator past the list limit, even when two arrive together, so lists and totals are never cut short", async () => {
    const clientId = `${database.prefix}_b`;
    const held = await database.db.$count(creators, eq(creators.clientId, clientId));
    await database.db.execute(sql`
      insert into core.creators (client_id, name, platform, handle, created_by)
      select ${clientId}, 'Bulk', 'youtube', 'bulk' || n, ${actor.id}::uuid
      from generate_series(1, ${LIMITS.creatorRows - held - 1}::int) n`);
    const add = (handle: string) =>
      createCreator(database.db, {
        ...by(clientId),
        creator: { name: "Bulk", platform: "x", handle, followers: null, niche: null },
      });
    const together = await Promise.all([add("one.more"), add("two.more")]);
    expect(together.map((saved) => saved.kind).sort()).toEqual(["full", "saved"]);
    expect(await add("three.more")).toEqual({ kind: "full", limit: LIMITS.creatorRows });
    await database.db.delete(creators).where(and(eq(creators.clientId, clientId), eq(creators.name, "Bulk")));
  });

  it("stores contact details sealed, audits each view and erases them when the creator is archived", async () => {
    const creatorId = await creator(clientA, "sealed");
    const contact = JSON.stringify({ email: "creator@example.invalid", phone: null });
    await setCreatorContact(database.db, { ...by(clientA), creatorId, box, contact });
    const stored = await database.db.$client<{ contact_sealed: string | null }[]>`
      select contact_sealed from core.creators where id = ${creatorId}`;
    expect(stored[0]?.contact_sealed).toMatch(/^v1\./);
    expect(stored[0]?.contact_sealed).not.toContain("example");
    expect(await revealCreatorContact(database.db, { ...by(clientB), creatorId, box })).toBeNull();
    expect(await revealCreatorContact(database.db, { ...by(clientA), creatorId, box })).toBe(contact);
    const audited = await database.db.$client<{ verb: string; payload: unknown }[]>`
      select verb, payload from core.audit_log where target = ${`creator:${clientA}:${creatorId}`} order by id`;
    expect(audited).toEqual([
      { verb: "creator.create", payload: {} },
      { verb: "creator.contact_set", payload: {} },
      { verb: "creator.contact_view", payload: {} },
    ]);
    await archiveCreator(database.db, { ...by(clientA), creatorId });
    expect(await revealCreatorContact(database.db, { ...by(clientA), creatorId, box })).toBeNull();
  });

  it("refuses another client's creator, an archived creator and a code already in use", async () => {
    const [campaignId, mine, other, gone, third] = await Promise.all([
      campaign(clientA, "Booking rules"),
      creator(clientA, "booked"),
      creator(clientB, "foreign"),
      creator(clientA, "gone"),
      creator(clientA, "third"),
    ]);
    await archiveCreator(database.db, { ...by(clientA), creatorId: gone });
    const book = (creatorId: string, coupon_code: string | null) =>
      bookCreator(database.db, { ...by(clientA), campaignId, creatorId, terms: { ...terms, coupon_code } });
    const booked = idOf(await book(mine, "RULES10"));
    expect(await book(other, null)).toEqual({ kind: "not_found" });
    expect(await book(gone, null)).toEqual({ kind: "not_found" });
    expect(await book(third, "RULES10")).toEqual({ kind: "duplicate", constraint: "creator_bookings_coupon" });
    expect(await book(mine, "FRESH10")).toEqual({
      kind: "duplicate",
      constraint: "creator_bookings_campaign_creator",
    });
    expect(await changeBooking(database.db, { ...by(clientB), bookingId: booked, terms })).toEqual({
      kind: "not_found",
    });
  });

  it("moves a deliverable from submitted to posted only through approval, and records usage rights", async () => {
    const [campaignId, creatorId] = await Promise.all([campaign(clientA, "Flow"), creator(clientA, "flow")]);
    const bookingId = idOf(await bookCreator(database.db, { ...by(clientA), campaignId, creatorId, terms }));
    const deliverableId = await deliverable(clientA, bookingId);
    const change = (value: DeliverableChange, clientId = clientA) =>
      changeDeliverable(database.db, { ...by(clientId), deliverableId, change: value });
    const assetRef = `creator-content/${clientA}/${deliverableId}.png`;
    const seen = { asset_ref: assetRef, post_url: null };
    const approve: DeliverableChange = { kind: "approve", disclosure_checked: true, seen };
    const post: DeliverableChange = {
      kind: "post",
      post_url: "https://www.instagram.com/reel/abc",
      posted_on: "2026-11-22",
    };
    expect(await change(approve)).toEqual({ kind: "not_found" });
    const open = (clientId = clientA) => takesFile(database.db, { clientId, deliverableId });
    expect([await open(), await open(clientB)]).toEqual([true, false]);
    expect((await submitDeliverableFile(database.db, { ...by(clientA), deliverableId, assetRef })).kind).toBe("saved");
    expect(await change(approve, clientB)).toEqual({ kind: "not_found" });
    expect((await change({ kind: "request_changes", feedback: "Show the label." })).kind).toBe("saved");
    expect(await change(post)).toEqual({ kind: "not_found" });
    expect((await submitDeliverableFile(database.db, { ...by(clientA), deliverableId, assetRef })).kind).toBe("saved");
    const older = { ...seen, asset_ref: `creator-content/${clientA}/older.png` };
    expect(await change({ ...approve, seen: older })).toEqual({ kind: "not_found" });
    expect((await change(approve)).kind).toBe("saved");
    expect(await open()).toBe(false);
    expect(await submitDeliverableFile(database.db, { ...by(clientA), deliverableId, assetRef })).toEqual({
      kind: "not_found",
    });
    const rights = { kind: "paid_ads", starts_on: "2026-11-22", ends_on: "2027-02-22", proof: "Contract 4" } as const;
    expect((await change({ kind: "rights", rights })).kind).toBe("saved");
    expect((await change(post)).kind).toBe("saved");
    const board = await creatorBoard(database.db, scope(clientA));
    expect(board.deliverables.find((row) => row.id === deliverableId)).toMatchObject({
      status: "posted",
      feedback: null,
      postedOn: "2026-11-22",
      rights,
    });
    expect((await creatorBoard(database.db, scope(clientB))).deliverables).toEqual([]);
  });

  it("refuses rights without proof at the database", async () => {
    const [campaignId, creatorId] = await Promise.all([campaign(clientA, "Proof"), creator(clientA, "proof")]);
    const bookingId = idOf(await bookCreator(database.db, { ...by(clientA), campaignId, creatorId, terms }));
    const deliverableId = await deliverable(clientA, bookingId);
    const code = await database.db.$client`
      update core.creator_deliverables set rights_kind = 'paid_ads', rights_starts_on = '2026-11-01' where id = ${deliverableId}`.then(
      () => "accepted",
      pgErrorCode,
    );
    expect(code).toBe("23514");
  });

  it("counts each paid order once by code from the campaign start, and says which are also matched elsewhere", async () => {
    expect(await creatorSales(database.db, scope(clientB))).toEqual({ kind: "no_orders_synced" });
    const [campaignId, first, second, unused] = await Promise.all([
      campaign(clientB, "Codes"),
      creator(clientB, "code.one"),
      creator(clientB, "code.two"),
      creator(clientB, "code.none"),
    ]);
    const book = async (creatorId: string, coupon_code: string) =>
      idOf(await bookCreator(database.db, { ...by(clientB), campaignId, creatorId, terms: { ...terms, coupon_code } }));
    const [one, two, none] = [await book(first, "ONE10"), await book(second, "TWO10"), await book(unused, "NONE10")];
    const db = database.db.$client;
    const schema = db(`c_${clientB}`);
    const order = (id: string, row: { at: string; codes: string[]; status?: string }) => db`
      insert into ${schema}.orders (order_id, created_at, total_paise, discount_codes, financial_status)
      values (${id}, ${row.at}, 100000, ${row.codes}, ${row.status ?? "paid"})`;
    await order("before", { at: "2026-11-09T18:29:00Z", codes: ["ONE10"] });
    await order("first-minute", { at: "2026-11-09T18:31:00Z", codes: [" one10 "] });
    await order("both", { at: "2026-11-12T10:00:00Z", codes: ["TWO10", "ONE10"] });
    await order("refunded", { at: "2026-11-12T10:00:00Z", codes: ["ONE10"], status: "refunded" });
    await order("plain", { at: "2026-11-12T10:00:00Z", codes: [] });
    await db`insert into ${schema}.campaigns (platform, campaign_id, name, status, coupon_code)
      values ('social', 'c1', 'Festive reels', 'live', 'two10')`;
    await db`insert into ${schema}.order_attribution (order_id, channel, platform, campaign_id, method, landing_source)
      values ('both', 'social', 'social', 'c1', 'coupon', 'direct')`;
    const sales = await creatorSales(database.db, scope(clientB));
    if (sales.kind !== "measured") throw new Error("orders are synced");
    expect(sales.byBooking.get(one)).toEqual({ orders: 1, revenuePaise: 100_000, alsoMatched: 0 });
    expect(sales.byBooking.get(two)).toEqual({ orders: 1, revenuePaise: 100_000, alsoMatched: 1 });
    expect(sales.byBooking.has(none)).toBe(false);
    expect([...sales.campaignCodes]).toEqual([["TWO10", "Festive reels"]]);
  });
});

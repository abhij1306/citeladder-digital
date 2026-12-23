import { LIMITS } from "@citeladder/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cleanTablesFor } from "./clean.ts";
import { createClient } from "./clients.ts";
import { syncCrmLeads, type CrmLeadRecord } from "./lead-sync.ts";
import { createTestDatabase, testDatabaseUrl, type TestDatabase } from "./test-database.ts";

const adminUrl = testDatabaseUrl();
const FIRST = new Date("2026-12-10T06:00:00Z");
const LATER = new Date("2026-12-12T06:00:00Z");
const PIPELINE = ["NEW", "SCREENING", "MEETING", "PROPOSAL", "CUSTOMER"].map((value) => ({ value, label: value }));

function lead(leadRef: string, changes: Partial<CrmLeadRecord> = {}): CrmLeadRecord {
  return {
    leadRef,
    createdAt: new Date("2026-12-01T06:00:00Z"),
    stage: "NEW",
    closeDate: null,
    amount: null,
    contactKey: null,
    sourceLabel: null,
    utmSource: null,
    utmMedium: null,
    utmCampaign: null,
    campaignId: null,
    ...changes,
  };
}

describe.skipIf(adminUrl === undefined)("leads synced from a CRM", () => {
  let database: TestDatabase;
  let clientId: string;
  const sync = (leads: readonly CrmLeadRecord[], now: Date) =>
    syncCrmLeads(database.db, { clientId, recordSource: "twenty", pipeline: PIPELINE, leads, now });
  const stored = async () => {
    const { leads } = cleanTablesFor(clientId);
    const rows = await database.db.select().from(leads);
    return new Map(rows.map((row) => [row.leadRef, row]));
  };

  beforeAll(async () => {
    database = await createTestDatabase(adminUrl ?? "");
    clientId = `${database.prefix}_crm`;
    await createClient(database.db, {
      client: { slug: clientId, name: "CRM", businessModel: "lead_gen" },
      actor: "test",
    });
    const tables = cleanTablesFor(clientId);
    await database.db
      .insert(tables.campaigns)
      .values([
        { platform: "meta", campaignId: "m1", name: "Enquiries", status: "ACTIVE" },
        { platform: "google", campaignId: "9123456780", name: "Search", status: "ENABLED" },
      ]);
    await database.db
      .insert(tables.leads)
      .values({ recordSource: "csv", leadRef: "S-1", createdAt: FIRST, stage: "new", qualified: false });
  });

  afterAll(() => database.close());

  it("adds leads with their stage, value and campaign, and keeps personal details out", async () => {
    const amount = { paise: 45_000_000, currency: "INR" };
    const counts = await sync(
      [
        lead("a", { campaignId: "m1", sourceLabel: "asha@example.test" }),
        lead("b", { stage: "CUSTOMER", amount, closeDate: new Date("2026-12-09T06:00:00Z") }),
        lead("c", { stage: "CUSTOMER", amount: { ...amount, currency: "USD" }, sourceLabel: "9876543210" }),
        lead("d", { stage: "MEETING", amount, sourceLabel: "Referral" }),
      ],
      FIRST,
    );
    expect(counts).toEqual({ leads: 4, added: 4, changed: 0, removed: 0 });
    const rows = await stored();
    expect(rows.get("a")).toMatchObject({ stage: "new", qualified: false, sourceLabel: null });
    expect(rows.get("b")).toMatchObject({
      stage: "won",
      valuePaise: 45_000_000,
      wonAt: new Date("2026-12-09T06:00:00Z"),
    });
    expect(rows.get("c")).toMatchObject({ stage: "won", valuePaise: null, sourceLabel: null });
    expect(rows.get("d")).toMatchObject({ stage: "qualified", valuePaise: null, sourceLabel: "Referral" });
    const { leadAttribution } = cleanTablesFor(clientId);
    const matched = await database.db.select().from(leadAttribution);
    expect(matched.find((row) => row.leadRef === "a")).toMatchObject({ method: "campaign_id", campaignId: "m1" });
  });

  it("follows stage moves and deletions in the CRM and leaves imported leads alone", async () => {
    const counts = await sync([lead("a", { stage: "PROPOSAL", campaignId: "m1" })], LATER);
    expect(counts).toEqual({ leads: 1, added: 0, changed: 1, removed: 3 });
    const rows = await stored();
    expect([...rows.keys()].toSorted()).toEqual(["S-1", "a"]);
    expect(rows.get("a")).toMatchObject({ stage: "opportunity", qualified: true, qualifiedAt: LATER });
    expect(await sync([lead("a", { stage: "PROPOSAL", campaignId: "m1" })], LATER)).toMatchObject({ changed: 0 });
  });

  it("keeps a campaign ID only when it cannot be someone's contact", async () => {
    await sync(
      [
        lead("known", { campaignId: "9123456780" }),
        lead("later", { campaignId: "120210000000000001" }),
        lead("email", { campaignId: "asha@example.test" }),
        lead("phone", { campaignId: "9876543210" }),
      ],
      FIRST,
    );
    const rows = await stored();
    expect(["known", "later", "email", "phone"].map((ref) => rows.get(ref)?.campaignId)).toEqual([
      "9123456780",
      "120210000000000001",
      null,
      null,
    ]);
  });

  it("writes and removes more leads than one turn holds", async () => {
    const many = Array.from({ length: LIMITS.writeBatchRows * 2 + 5 }, (_, at) => lead(`many-${at}`));
    expect(await sync(many, FIRST)).toEqual({ leads: many.length, added: many.length, changed: 0, removed: 4 });
    expect(await sync([lead("many-0")], FIRST)).toEqual({
      leads: 1,
      added: 0,
      changed: 0,
      removed: many.length - 1,
    });
    expect([...(await stored()).keys()].toSorted()).toEqual(["S-1", "many-0"]);
  });
});

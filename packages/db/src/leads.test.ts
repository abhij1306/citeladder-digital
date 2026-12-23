import { asc } from "drizzle-orm";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cleanTablesFor } from "./clean.ts";
import { createClient } from "./clients.ts";
import { importLeads } from "./lead-imports.ts";
import { leadCampaigns, leadChannels, leadKpis } from "./lead-insights.ts";
import { matchLeads } from "./lead-matching.ts";
import { createTestDatabase, testDatabaseUrl, type TestDatabase } from "./test-database.ts";
import { periodRange } from "@citeladder/core";

const adminUrl = testDatabaseUrl();
const NOW = new Date("2026-12-04T06:30:00Z");
const LATER = new Date("2026-12-10T06:30:00Z");
const TIME_ZONE = "Asia/Kolkata";

const FIRST = `Record Id,Full Name,Phone,Email,Created Time,Lead Status,Lead Source,Campaign Name,UTM Campaign,Amount,Close Date
L1,Asha Example,9876543210,asha@example.com,2026-11-01 00:10,New,Facebook Ads,,,,
L2,Ravi Example,9876543211,ravi@example.com,02/11/2026 02:30 PM,Qualified,Google Ads,,brand,,
L3,Mira Example,9876543212,mira@example.com,2026-11-03,Closed Won,Facebook,Admissions,,"₹1,20,000",2026-11-20
L4,Dev Example,9876543213,dev@example.com,2026-11-04,Closed Won,Walk-in,,,,
L5,Isha Example,9876543214,isha@example.com,2026-10-31 23:50,Contacted,,,,,`;

const HEADER = "Lead ID,Created date,Stage";

describe.skipIf(adminUrl === undefined)("leads", () => {
  let database: TestDatabase;
  let probe: postgres.Sql;
  let client: string;
  let other: string;

  const upload = (csv: string, options: { stages?: Record<string, "qualified">; now?: Date } = {}) =>
    importLeads(database.db, {
      clientId: client,
      csv,
      stages: options.stages ?? {},
      uploadedBy: "marketer@example.com",
      now: options.now ?? NOW,
    });
  const lead = async (ref: string) =>
    (await probe.unsafe(`select * from "c_${client}".leads where lead_ref = '${ref}'`))[0];
  const november = () => ({
    clientId: client,
    timeZone: TIME_ZONE,
    period: periodRange({ kind: "month", month: "2026-11" }, TIME_ZONE),
  });

  beforeAll(async () => {
    database = await createTestDatabase(adminUrl ?? "");
    probe = postgres(database.url, { max: 1, onnotice: () => undefined });
    client = `${database.prefix}_l`;
    other = `${database.prefix}_o`;
    await createClient(database.db, {
      client: { slug: client, name: "Leads", businessModel: "lead_gen" },
      actor: "test",
    });
    await createClient(database.db, { client: { slug: other, name: "Other" }, actor: "test" });
    const tables = cleanTablesFor(client);
    await database.db.insert(tables.campaigns).values([
      { platform: "meta", campaignId: "m1", name: "Admissions", status: "live" },
      { platform: "google", campaignId: "g1", name: "Brand search", status: "live", utmCampaign: "brand" },
    ]);
    await database.db.insert(tables.adDaily).values([
      {
        platform: "meta",
        campaignId: "m1",
        adId: "a1",
        date: "2026-11-05",
        spendPaise: 600_000,
        impressions: 1000,
        clicks: 50,
        platformOrders: 0,
        platformRevenuePaise: 0,
        platformLeads: 5,
      },
      {
        platform: "google",
        campaignId: "g1",
        adId: "a2",
        date: "2026-11-06",
        spendPaise: 300_000,
        impressions: 500,
        clicks: 20,
        platformOrders: 2,
        platformRevenuePaise: 0,
      },
    ]);
    expect(await upload(FIRST)).toEqual({ kind: "imported", rowsRead: 5, added: 5, changed: 0 });
  });

  afterAll(async () => {
    await probe.end({ timeout: 5 });
    await database.close();
  });

  it("stores no name, phone or email from the file anywhere in the client's schema", async () => {
    const stored = await probe.unsafe(
      `select string_agg(l::text, ' ') as text from (select l::text from "c_${client}".leads l union all select i::text from "c_${client}".lead_imports i) l`,
    );
    const text = String(stored[0]?.["text"]);
    expect(text).toContain("L1");
    expect(text).not.toMatch(/Example,|Asha|98765|asha@|ravi@/);
  });

  it("reads each date in the client's time zone, day first", async () => {
    expect(await lead("L2")).toMatchObject({ created_at: new Date("2026-11-02T09:00:00Z"), stage: "qualified" });
    expect(await lead("L1")).toMatchObject({ created_at: new Date("2026-10-31T18:40:00Z") });
  });

  it("compares claimed leads with recorded leads and prices each outcome on channel-matched leads", async () => {
    expect(await leadKpis(database.db, november())).toEqual({
      leads: 4,
      qualified: 3,
      customers: 2,
      valuedCustomers: 1,
      revenuePaise: 12_000_000,
      channelLeads: 3,
      channelQualified: 2,
      channelCustomers: 1,
      spendPaise: 900_000,
      costPerLeadPaise: 300_000,
      costPerQualifiedLeadPaise: 450_000,
      costPerCustomerPaise: 900_000,
      claimedLeads: 7,
      adLeads: 3,
      overClaimedLeads: 4,
    });
  });

  it("splits leads by channel and keeps leads without one under their origin", async () => {
    const rows = await leadChannels(database.db, november());
    expect(rows.filter((row) => row.leads > 0)).toMatchObject([
      { kind: "channel", source: "meta_ads", spendPaise: 600_000, claimedLeads: 5, leads: 2, customers: 1 },
      { kind: "channel", source: "google_ads", spendPaise: 300_000, claimedLeads: 2, leads: 1, qualified: 1 },
      { kind: "unmatched", source: "offline", leads: 1, customers: 1, revenuePaise: null },
    ]);
  });

  it("gives a campaign without a customer no cost per customer", async () => {
    expect(await leadCampaigns(database.db, november())).toMatchObject([
      { campaignId: "m1", leads: 1, customers: 1, costPerCustomerPaise: 600_000 },
      { campaignId: "g1", leads: 1, customers: 0, costPerLeadPaise: 300_000, costPerCustomerPaise: null },
    ]);
  });

  it("updates known leads: dates a change it saw, keeps a lost lead qualified and drops the value of a lost sale", async () => {
    const next = `${HEADER},Lead Source\nL1,2026-11-01 00:10,Qualified,Facebook Ads\nL2,2026-11-02 14:30,Lost,Google Ads\nL3,2026-11-03,Lost,Facebook`;
    expect(await upload(next, { now: LATER })).toEqual({ kind: "imported", rowsRead: 3, added: 0, changed: 3 });
    expect(await lead("L1")).toMatchObject({ qualified: true, qualified_at: LATER });
    expect(await lead("L2")).toMatchObject({ stage: "lost", qualified: true, qualified_at: null });
    expect(await lead("L3")).toMatchObject({ stage: "lost", qualified: true, won_at: null, value_paise: null });
    expect(await upload(next, { now: LATER })).toMatchObject({ added: 0, changed: 0 });
  });

  it("asks what an unknown stage means, then remembers the answer", async () => {
    const csv = `${HEADER}\nN1,2026-11-10,Counselling done`;
    expect(await upload(csv)).toEqual({ kind: "unknown_stages", rowsRead: 1, words: ["Counselling done"] });
    expect(await lead("N1")).toBeUndefined();
    expect(await upload(csv, { stages: { "Counselling done": "qualified" } })).toMatchObject({ added: 1 });
    expect(await upload(csv.replace("N1", "N2"))).toMatchObject({ kind: "imported", added: 1 });
  });

  it.each([
    ["a missing column", "Lead ID,Stage\nX1,New", "Missing columns: Created date"],
    ["a bad date", `${HEADER}\nX1,31-31-2026,New`, "Created date is not a date such as 2026-11-30 or 30-11-2026 14:30"],
    ["a future date", `${HEADER}\nX1,2027-01-01,New`, "Created date is in the future"],
    ["an email as lead ID", `${HEADER}\na@example.com,2026-11-01,New`, "Lead ID holds an email address"],
    ["a repeated lead", `${HEADER}\nX1,2026-11-01,New\nX1,2026-11-01,New`, "repeats the lead ID of row 2"],
    [
      "phone numbers as lead IDs",
      `${HEADER}\n+91 98765 43210,2026-11-01,New`,
      "The lead ID column holds phone numbers. Use the CRM's own record ID so no contact details are stored.",
    ],
  ])("rejects the whole file for %s and stores nothing", async (_, csv, reason) => {
    const result = await upload(csv);
    expect(result).toMatchObject({ kind: "rejected" });
    expect(result.kind === "rejected" ? result.rejections[0]?.reason : null).toBe(reason);
    expect(await lead("X1")).toBeUndefined();
  });

  it("moves leads to a campaign that appears later", async () => {
    const tables = cleanTablesFor(client);
    await upload(`${HEADER},UTM Campaign\nC1,2026-11-12,New,spring`);
    await database.db
      .insert(tables.campaigns)
      .values({ platform: "meta", campaignId: "m9", name: "Spring", status: "live", utmCampaign: "spring" });
    await matchLeads(database.db, tables);
    const rows = await database.db.select().from(tables.leadAttribution).orderBy(asc(tables.leadAttribution.leadRef));
    expect(rows.find((row) => row.leadRef === "C1")).toMatchObject({ method: "utm", campaignId: "m9" });
  });

  it("matches more leads than one batch", async () => {
    const rows = Array.from({ length: 1_005 }, (_, at) => `B${at},2026-09-01,New`);
    expect(await upload([HEADER, ...rows].join("\n"))).toMatchObject({ added: 1_005 });
    const [counted] = await probe.unsafe(
      `select count(*)::int as missing from "c_${client}".leads l where not exists (select 1 from "c_${client}".lead_attribution a where a.lead_ref = l.lead_ref)`,
    );
    expect(counted).toEqual({ missing: 0 });
  });

  it("keeps leads inside their client: the agent role reads its own and is refused another's", async () => {
    const readAs = (schema: string) =>
      probe.begin(async (tx) => {
        await tx.unsafe(`set local role "agent_ro_${client}"`);
        return tx.unsafe(`select count(*)::int as leads from "c_${schema}".leads`);
      });
    expect((await readAs(client))[0]?.["leads"]).toBeGreaterThan(0);
    await expect(readAs(other)).rejects.toMatchObject({ code: "42501" });
  });
});

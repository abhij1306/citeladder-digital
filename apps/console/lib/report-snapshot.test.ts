import { cleanTablesFor, createClient, createUser, importLeads, saveGoals } from "@citeladder/db";
import { createTestDatabase, testDatabaseUrl, type TestDatabase } from "@citeladder/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { reportView, takeSnapshot } from "./reports";

const adminUrl = testDatabaseUrl();
const NOW = new Date("2026-12-04T06:30:00Z");
const LEADS = `Record Id,Created Time,Lead Status,Lead Source,Campaign Name
O1,2026-10-01,New,Facebook,Admissions
O2,2026-10-31,New,Facebook,Admissions
L1,2026-11-01,New,Facebook,Admissions
L2,2026-11-12,Qualified,Facebook,Admissions
L3,2026-11-20,Closed Won,Facebook,Admissions
L4,2026-12-03,New,Walk-in,`;

describe.skipIf(adminUrl === undefined)("the report of a lead generation client", () => {
  let database: TestDatabase;
  let clientId: string;

  beforeAll(async () => {
    database = await createTestDatabase(adminUrl ?? "");
    const { db } = database;
    clientId = `${database.prefix}_leads`;
    await createClient(db, { client: { slug: clientId, name: "Leads", businessModel: "lead_gen" }, actor: "t" });
    const tables = cleanTablesFor(clientId);
    await db
      .insert(tables.campaigns)
      .values({ platform: "meta", campaignId: "m1", name: "Admissions", status: "live" });
    await db.insert(tables.adDaily).values(
      ["2026-10-01", "2026-11-05", "2026-12-03"].map((date) => ({
        platform: "meta" as const,
        campaignId: "m1",
        adId: "a1",
        date,
        spendPaise: 900_000,
        impressions: 1000,
        clicks: 50,
        platformOrders: 0,
        platformRevenuePaise: 0,
        platformLeads: 5,
      })),
    );
    await importLeads(db, { clientId, csv: LEADS, stages: {}, uploadedBy: "t", now: NOW });
    const email = "leads@example.com";
    const id = await createUser(db, { user: { email, name: "L", role: "admin" }, actor: "t" });
    const change = { month: "2026-11", targets: { leads: 4, cost_per_lead: 400_000 } };
    await saveGoals(db, { clientId, user: { id, email }, change });
  }, 60_000);

  afterAll(() => database.close());

  it("shows leads, what became of them and what each cost", async () => {
    const snapshot = await takeSnapshot(database.db, {
      clientId,
      timeZone: "Asia/Kolkata",
      businessModel: "lead_gen",
      today: "2026-12-04",
      month: "2026-11",
    });
    const view = reportView("2026-11", { snapshot, hidden: [] });
    expect(view.figures.map(({ label, value, change, verdict }) => [label, value, change, verdict?.word])).toEqual([
      ["Leads", "3", "up 50%", "Missed"],
      ["Qualified leads", "2", null, undefined],
      ["Customers won", "1", null, undefined],
      ["Spend", "₹9K", "about the same", undefined],
      ["Cost per lead", "₹3,000", "down 33%", "Met"],
      ["Cost per qualified lead", "₹4,500", null, undefined],
    ]);
    expect(view.counted).toBe("Leads");
    expect(view.channels).toMatchObject([{ label: "Meta ads", results: "3", cost: "₹3,000" }]);
    expect(view.missing).toEqual([]);
  });
});

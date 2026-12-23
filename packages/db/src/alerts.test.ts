import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { alerts } from "./alert-schema.ts";
import { raiseAlerts, summaryFacts } from "./alerts.ts";
import { cleanTablesFor } from "./clean.ts";
import { createClient } from "./clients.ts";
import { importLeads } from "./lead-imports.ts";
import { goals, users } from "./schema.ts";
import { createTestDatabase, testDatabaseUrl, type TestDatabase } from "./test-database.ts";

const adminUrl = testDatabaseUrl();
const AT = { today: "2026-12-16", now: new Date("2026-12-16T05:00:00Z") };
const TIME_ZONE = "Asia/Kolkata";
const LEADS = `Lead ID,Created date,Stage
L1,2026-12-01 10:00,New
L2,2026-12-01 11:00,New
L3,2026-12-08 10:00,New
L4,2026-12-15 23:30,New
L5,2026-12-16 09:00,New`;

describe.skipIf(adminUrl === undefined)("alerts for a lead generation client", () => {
  let database: TestDatabase;
  let mine: string;
  let other: string;
  let setBy: string;
  const scope = (id: string) => ({ id, name: "Leads", timeZone: TIME_ZONE, sellsOnline: false });

  beforeAll(async () => {
    database = await createTestDatabase(adminUrl ?? "");
    mine = `${database.prefix}_mine`;
    other = `${database.prefix}_other`;
    for (const slug of [mine, other]) {
      await createClient(database.db, { client: { slug, name: slug, businessModel: "lead_gen" }, actor: "test" });
    }
    await importLeads(database.db, {
      clientId: mine,
      csv: LEADS,
      stages: {},
      uploadedBy: "marketer@example.com",
      now: AT.now,
    });
    const [user] = await database.db
      .insert(users)
      .values({ email: `${database.prefix}@example.com`, name: "Marketer", role: "marketer" })
      .returning({ id: users.id });
    if (user === undefined) throw new Error("no user");
    setBy = user.id;
    const goal = { clientId: mine, setBy };
    await database.db.insert(goals).values([
      { ...goal, month: "2026-12-01", metric: "leads", value: 310 },
      { ...goal, month: "2026-12-01", metric: "customers", value: 50 },
      { ...goal, month: "2026-11-01", metric: "leads", value: 310 },
    ]);
  });

  afterAll(async () => {
    await database.close();
  });

  it("counts each lead on its day in the client's time, up to yesterday, for this client only", async () => {
    const { leads } = await summaryFacts(database.db, scope(mine), AT);
    expect(leads).toEqual([
      { date: "2026-12-01", leads: 2 },
      { date: "2026-12-08", leads: 1 },
      { date: "2026-12-15", leads: 1 },
    ]);
    const theirs = await summaryFacts(database.db, scope(other), AT);
    expect([theirs.leads, theirs.goals]).toEqual([[], []]);
  });

  it("raises this month's lead goal once, and never one that still fills up later", async () => {
    expect(await raiseAlerts(database.db, scope(mine), AT)).toMatchObject({ raised: 1 });
    const [raised] = await database.db.select().from(alerts).where(eq(alerts.clientId, mine));
    expect(raised).toMatchObject({ rule: "goal_off_track", subject: "2026-12:leads", path: "/goals?month=2026-12" });
    await database.db
      .update(alerts)
      .set({ createdAt: new Date("2026-12-08T05:00:00Z") })
      .where(eq(alerts.clientId, mine));
    expect(await raiseAlerts(database.db, scope(mine), AT)).toMatchObject({ raised: 0 });
    expect(await raiseAlerts(database.db, scope(other), AT)).toMatchObject({ raised: 0 });
  });

  it("waits when leads or one of two running ad accounts stop loading", async () => {
    const lateLeads = { ...AT, today: "2026-12-19" };
    expect((await summaryFacts(database.db, scope(mine), lateLeads)).goals).toEqual([]);

    const tables = cleanTablesFor(other);
    const spendDay = (platform: "meta" | "google", date: string) => ({
      platform,
      campaignId: platform,
      adId: platform,
      date,
      spendPaise: 100_00,
      impressions: 10,
      clicks: 1,
      platformOrders: 0,
      platformRevenuePaise: 0,
    });
    await database.db.insert(goals).values({
      clientId: other,
      setBy,
      month: "2026-12-01",
      metric: "spend",
      value: 9_000_00,
    });
    await database.db.insert(tables.campaigns).values([
      { platform: "meta", campaignId: "meta", name: "Meta", status: "live" },
      { platform: "google", campaignId: "google", name: "Google", status: "live" },
    ]);
    await database.db
      .insert(tables.adDaily)
      .values([
        spendDay("meta", "2026-12-01"),
        spendDay("meta", "2026-12-15"),
        spendDay("google", "2026-12-01"),
        spendDay("google", "2026-12-10"),
      ]);
    expect((await summaryFacts(database.db, scope(other), AT)).goals).toEqual([]);

    await database.db.insert(tables.adDaily).values(spendDay("google", "2026-12-15"));
    expect((await summaryFacts(database.db, scope(other), AT)).goals).toMatchObject([{ metric: "spend" }]);
  });
});

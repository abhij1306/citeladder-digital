import {
  createClient,
  createUser,
  goalHistory,
  goalReadings,
  goalTargets,
  newestSourceDays,
  saveGoals,
  schema,
} from "@citeladder/db";
import { testDatabaseUrl } from "@citeladder/db/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { seedDemoGoals } from "./demo/goals.ts";
import { createDemoClient, seedOnce, type DemoClient } from "./test-support.ts";

const adminUrl = testDatabaseUrl();
const TZ = "Asia/Kolkata";

describe.skipIf(adminUrl === undefined)("goals on the demo client", () => {
  let demo: DemoClient;
  let user: { id: string; email: string };

  beforeAll(async () => {
    demo = await createDemoClient(adminUrl ?? "");
    const email = "goals@example.com";
    const id = await createUser(demo.database.db, { user: { email, name: "Goal Setter", role: "admin" }, actor: "t" });
    user = { id, email };
    await seedOnce(demo, ["ingest_shopify", "ingest_ads", "pull_engines"]);
  }, 120_000);

  afterAll(() => demo.database.close());

  it("reads the same November numbers as Home", async () => {
    const query = { clientId: demo.clientId, timeZone: TZ, from: "2026-11-01", to: "2026-11-30" };
    expect(await goalReadings(demo.database.db, query)).toEqual({
      store_revenue: 96_000_000,
      attributed_revenue: 47_800_000,
      spend: 12_640_000,
      cost_per_order: Math.round(12_640_000 / 214),
    });
    expect(await newestSourceDays(demo.database.db, query)).toEqual({ orders: "2026-11-30", ads: "2026-11-30" });
  });

  it("saves, changes and clears goals for one month of one client, with an audit row", async () => {
    const { db, prefix } = demo.database;
    const other = `${prefix}_other`;
    await createClient(db, { client: { slug: other, name: "Other" }, actor: "t" });
    const save = (clientId: string, targets: Record<string, number | null>) =>
      saveGoals(db, { clientId, user, change: { month: "2026-08", targets } });
    await save(demo.clientId, { spend: 100, store_revenue: 900 });
    await save(other, { spend: 7 });
    await save(demo.clientId, { spend: 200, store_revenue: null });
    const read = (clientId: string) => goalTargets(db, { clientId, from: "2026-08", to: "2026-08" });
    expect(await read(demo.clientId)).toEqual(new Map([["2026-08", { spend: 200 }]]));
    expect(await read(other)).toEqual(new Map([["2026-08", { spend: 7 }]]));
    const audit = await db.select().from(schema.auditLog).where(eq(schema.auditLog.verb, "goals.set"));
    expect(audit).toHaveLength(3);
    expect(audit[0]).toMatchObject({ actor: user.email, target: `client:${demo.clientId}` });
  });

  it("lists earlier months newest first, only where goals were set", async () => {
    const { db } = demo.database;
    await seedDemoGoals(db, demo.clientId);
    const history = await goalHistory(db, { clientId: demo.clientId, timeZone: TZ, before: "2026-11" });
    expect(history.map((row) => row.month)).toEqual(["2026-10", "2026-09", "2026-08"]);
    expect(history[0]).toMatchObject({
      targets: { attributed_revenue: 40_000_000 },
      readings: { attributed_revenue: 40_500_000 },
    });
  });

  it("answers no cost and no spend for a client without data", async () => {
    const query = { clientId: `${demo.database.prefix}_other`, timeZone: TZ, from: "2026-11-01", to: "2026-11-30" };
    expect(await goalReadings(demo.database.db, query)).toMatchObject({ spend: null, cost_per_order: null });
    expect(await newestSourceDays(demo.database.db, query)).toEqual({ orders: null, ads: null });
  });
});

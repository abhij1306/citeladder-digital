import {
  createClient,
  createUser,
  goalMonth,
  goalReadings,
  goalTargets,
  saveGoals,
  schema,
  sourceSpans,
} from "@citeladder/db";
import { testDatabaseUrl } from "@citeladder/db/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEMO_GOALS, seedDemoGoals } from "./demo/goals.ts";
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
      leads: 0,
      qualified_leads: 0,
      customers: 0,
      cost_per_lead: null,
      cost_per_qualified_lead: null,
    });
    expect(await sourceSpans(demo.database.db, query)).toEqual({
      orders: { first: "2025-11-01", last: "2026-11-30" },
      leads: null,
      spend: { first: "2025-11-01", last: "2026-11-30" },
    });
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

  it("reads each metric only up to the last day of its own source", async () => {
    const { db } = demo.database;
    await seedDemoGoals(db, { clientId: demo.clientId, goals: DEMO_GOALS });
    const spans = {
      orders: { first: "2025-11-01", last: "2026-11-10" },
      leads: null,
      spend: { first: "2025-11-01", last: "2026-11-30" },
    };
    const query = { clientId: demo.clientId, timeZone: TZ, month: "2026-11", today: "2026-12-04", spans };
    const [month, firstDays] = await Promise.all([
      goalMonth(db, query),
      goalReadings(db, { ...query, from: "2026-11-01", to: "2026-11-10" }),
    ]);
    expect(month.get("spend")).toMatchObject({ actual: 12_640_000, coverage: { elapsedDays: 30 } });
    expect(month.get("store_revenue")).toMatchObject({
      actual: firstDays.store_revenue,
      coverage: { elapsedDays: 10, through: "2026-11-10" },
    });
    expect(month.get("cost_per_order")?.actual).toBe(firstDays.cost_per_order);
  });

  it("answers no cost and no spend for a client without data", async () => {
    const query = { clientId: `${demo.database.prefix}_other`, timeZone: TZ, from: "2026-11-01", to: "2026-11-30" };
    expect(await goalReadings(demo.database.db, query)).toMatchObject({ spend: null, cost_per_order: null });
    expect(await sourceSpans(demo.database.db, query)).toEqual({ orders: null, leads: null, spend: null });
  });
});

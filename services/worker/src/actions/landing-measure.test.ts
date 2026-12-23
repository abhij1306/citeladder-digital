import { randomUUID } from "node:crypto";
import { createLogger, LANDING_CONVERSION_QUERY } from "@citeladder/core";
import { cleanTablesFor, createClient, schema } from "@citeladder/db";
import { createTestDatabase, testDatabaseUrl, type TestDatabase } from "@citeladder/db/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { measureAction } from "./measure.ts";
import { NO_TARGETS } from "./targets.ts";
import { measureValue } from "./warehouse.ts";

const adminUrl = testDatabaseUrl();
const window = { from: "2026-11-01", to: "2026-11-15" };

describe.skipIf(adminUrl === undefined)("landing page measurement queries", () => {
  let database: TestDatabase;
  let clientId: string;
  const read = (queryId: string, params: Record<string, string>, span = window) =>
    measureValue(database.db, { clientId, timeZone: "Asia/Kolkata", queryId, window: span, params });

  beforeAll(async () => {
    database = await createTestDatabase(adminUrl ?? "");
    clientId = `${database.prefix}_measure`;
    await createClient(database.db, { client: { slug: clientId, name: clientId }, actor: "test" });
    const row = { landingPage: "/quilt", device: "mobile" as const };
    await database.db.insert(cleanTablesFor(clientId).landingPageEventsDaily).values([
      { ...row, date: "2026-11-01", event: "session", sessions: 900 },
      { ...row, date: "2026-11-14", event: "session", sessions: 100 },
      { ...row, date: "2026-11-15", event: "session", sessions: 5_000 },
      { ...row, date: "2026-11-14", event: "purchase", sessions: 25 },
      { ...row, landingPage: "/other", date: "2026-11-02", event: "session", sessions: 700 },
    ]);
  });

  afterAll(() => database.close());

  it("counts the page's visits and conversions up to the window's end", async () => {
    const params = { page: "/quilt", goal: "purchase" };
    expect(await read("landing_page_visits", params)).toBe(1_000);
    expect(await read("landing_page_conversions", params)).toBe(25);
    expect(await read("landing_page_conversion", params)).toBe(2.5);
  });

  it("reads a real zero as zero and an event GA4 never sent as unknown", async () => {
    expect(await read("landing_page_conversions", { page: "/other", goal: "purchase" })).toBe(0);
    expect(await read("landing_page_conversions", { page: "/other", goal: "generate_lead" })).toBeNull();
    expect(await read("landing_page_visits", { page: "/gone", goal: "purchase" })).toBeNull();
  });
});

describe.skipIf(adminUrl === undefined)("measuring a page fix", () => {
  const due = new Date("2026-11-28T19:00:00Z");
  let database: TestDatabase;
  let clientId: string;

  const measureAt = (actionId: string, now: Date) =>
    measureAction(
      {
        db: database.db,
        executionTargets: () => NO_TARGETS,
        contactKeySecret: "test-only",
        logger: createLogger("worker-test", () => undefined),
        now: () => now,
      },
      { clientId, actionId },
    );

  const pageDay = (date: string, purchases: number) => {
    const row = { landingPage: "/quilt", device: "mobile" as const, date };
    return database.db.insert(cleanTablesFor(clientId).landingPageEventsDaily).values([
      { ...row, event: "session", sessions: 5_000 },
      { ...row, event: "purchase", sessions: purchases },
    ]);
  };

  const measuringFix = async () => {
    const id = randomUUID();
    await database.db.insert(schema.actions).values({
      id,
      clientId,
      checkKey: "paid_vs_ai_answers",
      title: "Fix a landing page",
      priority: "high",
      impactKind: "conversion",
      confidence: "medium",
      finding: "The headline does not say what is offered.",
      evidence: [{ source: "sql", query: "page check", rows: 1, snapshot: [{ seen: "Welcome" }] }],
      reasoning: ["A marketer checked this page."],
      proposal: { type: "copy_change", executor: "manual_other", target: "/quilt", current: "a", proposed: "b" },
      measurement: {
        window_days: 14,
        metric: LANDING_CONVERSION_QUERY,
        query_id: LANDING_CONVERSION_QUERY,
        params: { page: "/quilt", goal: "purchase" },
      },
      fingerprint: `page_check:${id}`,
      status: "measuring",
    });
    await database.db.insert(schema.actionEvents).values({
      clientId,
      actionId: id,
      type: "executed",
      actor: "test",
      at: new Date("2026-11-15T06:00:00Z"),
    });
    return id;
  };

  const statusOf = async (id: string) => {
    const [row] = await database.db.select().from(schema.actions).where(eq(schema.actions.id, id));
    return row?.status;
  };

  beforeAll(async () => {
    database = await createTestDatabase(adminUrl ?? "");
    clientId = `${database.prefix}_fix`;
    await createClient(database.db, { client: { slug: clientId, name: clientId }, actor: "test" });
    await pageDay("2026-11-10", 100);
    await pageDay("2026-11-27", 200);
  });

  afterAll(() => database.close());

  it("waits for the window's last day of data, then judges the whole window", async () => {
    const late = await measuringFix();
    const never = await measuringFix();
    expect(await measureAt(late, due)).toEqual({ skipped: "waiting for the last days of landing page data" });
    expect(await statusOf(late)).toBe("measuring");
    expect(await measureAt(never, new Date("2026-12-02T00:00:00Z"))).toEqual({ outcome: "not_measured" });
    await pageDay("2026-11-28", 200);
    expect(await measureAt(late, due)).toEqual({ outcome: "improved" });
    expect(await statusOf(late)).toBe("verified");
  });
});

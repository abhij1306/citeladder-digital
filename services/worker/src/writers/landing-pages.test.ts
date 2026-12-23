import { NO_WAIT } from "@citeladder/adapters/kit/testing";
import { createLogger, periodRange } from "@citeladder/core";
import { cleanTablesFor, conversionData } from "@citeladder/db";
import { testDatabaseUrl } from "@citeladder/db/testing";
import { createApp } from "@citeladder/mocks-server";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runJob } from "../jobs.ts";
import { createDemoClient, demoDeps, type DemoClient } from "../test-support.ts";
import { ga4ConnectFromEnv } from "./sources.ts";
import { pullLandingPages } from "./landing-pages.ts";

const adminUrl = testDatabaseUrl();
const ORIGIN = "http://mocks.test";
const NOW = new Date("2026-12-01T03:00:00Z");

async function mockConnect(clientId: string) {
  const app = createApp();
  await app.request("/_admin/scenario/demo", { method: "POST" });
  const suffix = clientId.toUpperCase();
  const bodies: string[] = [];
  const connect = ga4ConnectFromEnv(
    {
      GA4_API_BASE: `${ORIGIN}/ga4/v1beta`,
      GOOGLE_OAUTH_TOKEN_URL: `${ORIGIN}/google/oauth2/token`,
      GA4_CLIENT_ID: "test",
      GA4_CLIENT_SECRET: "test",
      [`GA4_PROPERTY_ID_${suffix}`]: "properties/300000001",
      [`GA4_REFRESH_TOKEN_${suffix}`]: "test",
    },
    {
      fetch: async (url, init) => {
        if (typeof init?.body === "string" && url.endsWith(":runReport")) bodies.push(init.body);
        return app.request(url, init);
      },
      logger: createLogger("ga4-test", () => undefined),
      now: () => NOW,
      retry: NO_WAIT,
    },
  );
  return { connect, bodies };
}

describe.skipIf(adminUrl === undefined)("pull_ga4 writer", () => {
  let demo: DemoClient;

  beforeAll(async () => {
    demo = await createDemoClient(adminUrl ?? "");
  });

  afterAll(() => demo.database.close());

  it("says which settings are missing instead of failing", async () => {
    const db = demo.database.db;
    const ga4 = ga4ConnectFromEnv({}, { fetch, logger: createLogger("t", () => undefined), now: () => NOW });
    const result = await pullLandingPages({ db, ga4, now: () => NOW }, demo.clientId);
    expect(result["skipped"]).toContain("GA4_PROPERTY_ID_");
  });

  it("reads 90 days first, then only the last days, and replaces the days it reads", async () => {
    const { connect, bodies } = await mockConnect(demo.clientId);
    const base = demoDeps(demo);
    const deps = {
      ...base,
      writers: { ...base.writers, ga4: connect },
      now: () => NOW,
      enqueue: () => Promise.resolve(),
      followUp: () => Promise.resolve(),
    };
    const run = () =>
      runJob(deps, { name: "pull_ga4", id: "test", payload: { clientId: demo.clientId }, retried: false });
    expect(await run()).toMatchObject({ from: "2026-09-02", to: "2026-11-30", smallPagesGrouped: "false" });
    const table = cleanTablesFor(demo.clientId).landingPageEventsDaily;
    const { db } = demo.database;
    const total = () =>
      db
        .select({ sum: sql<string>`sum(${table.sessions})` })
        .from(table)
        .where(eq(table.event, "session"));
    const first = await total();
    expect(await run()).toMatchObject({ from: "2026-11-27", to: "2026-11-30" });
    expect(await total()).toEqual(first);
    expect(bodies[0]).not.toContain("eventName");
    expect(bodies[1]).toContain("generate_lead");
  });

  it("feeds the funnel with steps that only narrow and the GA4 purchase count", async () => {
    const data = await conversionData(demo.database.db, {
      clientId: demo.clientId,
      timeZone: "Asia/Kolkata",
      period: periodRange({ kind: "month", month: "2026-11" }, "Asia/Kolkata"),
      goal: "purchase",
    });
    const total = (event: string) =>
      data.counts.filter((row) => row.event === event).reduce((sum, row) => sum + row.sessions, 0);
    const steps = ["session", "view_item", "add_to_cart", "begin_checkout", "purchase"].map(total);
    expect(steps).toEqual(steps.toSorted((left, right) => right - left));
    expect(total("purchase")).toBe(402);
    expect(data.coverage?.days).toBe(30);
    expect(data.seen.has("generate_lead")).toBe(false);
  });
});

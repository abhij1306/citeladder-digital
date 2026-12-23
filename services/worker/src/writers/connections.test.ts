import { NO_WAIT } from "@citeladder/adapters/kit/testing";
import { createLogger, LIMITS, type ConnectionKind } from "@citeladder/core";
import { addConnection, boundedError, clientConnections, createClient, importReport } from "@citeladder/db";
import { testDatabaseUrl } from "@citeladder/db/testing";
import { createApp } from "@citeladder/mocks-server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runJob } from "../jobs.ts";
import { createDemoClient, demoDeps, runInline, TEST_NOW, type DemoClient } from "../test-support.ts";
import { connectionProbeFromEnv } from "./connection-probes.ts";
import { checkConnections, type ConnectionProbe } from "./connections.ts";
import { writerSourcesFromEnv } from "./sources.ts";

const adminUrl = testDatabaseUrl();
const ORIGIN = "http://mocks.test";
const MOCKS = createApp();
const DAY_AFTER_LAST_ORDER = new Date("2026-12-01T06:30:00Z");
const settings = {
  fetch: async (url: string, init?: RequestInit) => MOCKS.request(url, init),
  logger: createLogger("connections-test", () => undefined),
  retry: NO_WAIT,
  now: () => DAY_AFTER_LAST_ORDER,
};

function envFor(clientId: string): NodeJS.ProcessEnv {
  const suffix = clientId.toUpperCase();
  return {
    CITELADDER_API_BASE: `${ORIGIN}/citeladder`,
    CITELADDER_API_TOKEN: "test-token",
    META_GRAPH_BASE_URL: `${ORIGIN}/meta/v27.0`,
    [`META_ACCESS_TOKEN_${suffix}`]: "test-token",
    [`META_AD_ACCOUNT_${suffix}`]: "act_100000000001",
    LISTMONK_BASE_URL: "not a url",
    LISTMONK_API_USER: "api",
    LISTMONK_API_TOKEN: "token",
  };
}

const WIZARD: readonly (readonly [ConnectionKind, string])[] = [
  ["citeladder", "demo_home_textiles"],
  ["citeladder", "unknown_project"],
  ["meta_ads", "act_100000000001"],
  ["shopify", "demo-home-textiles.myshopify.com"],
  ["ga4", "properties/300000001"],
  ["twenty", "workspace"],
  ["listmonk", "client:demo"],
];

describe.skipIf(adminUrl === undefined)("check_connections writer", () => {
  let demo: DemoClient;
  let otherId: string;

  beforeAll(async () => {
    demo = await createDemoClient(adminUrl ?? "");
    otherId = `${demo.database.prefix}_other`;
    await createClient(demo.database.db, { client: { slug: otherId, name: "Other" }, actor: "test" });
    await Promise.all(
      [
        ...WIZARD.map(([kind, ref]) => ({ clientId: demo.clientId, kind, ref })),
        { clientId: otherId, kind: "shopify" as const, ref: "other.myshopify.com" },
      ].map((row) =>
        addConnection(demo.database.db, {
          clientId: row.clientId,
          kind: row.kind,
          externalRef: row.ref,
          method: "test",
          scopes: [],
        }),
      ),
    );
    await runInline(demo, { names: ["ingest_shopify"] });
  });

  afterAll(() => demo.database.close());

  it("sets each wizard-added connection from its adapter check or warehouse freshness", async () => {
    const db = demo.database.db;
    const probe = connectionProbeFromEnv(envFor(demo.clientId), { db, settings, contactKeySecret: "x".repeat(16) });
    const counts = await checkConnections({ db, probe, now: () => TEST_NOW }, demo.clientId);
    expect(counts).toEqual({ healthy: 3, attention: 3, off: 1, unchecked: 0 });
    const rows = (await clientConnections(db, demo.clientId)).rows.map((row) => ({
      kind: row.kind,
      ref: row.externalRef,
      state: row.state,
      lastSyncAt: row.lastSyncAt,
      lastError: row.lastError,
    }));
    expect(rows).toEqual([
      { kind: "citeladder", ref: "demo_home_textiles", state: "healthy", lastSyncAt: TEST_NOW, lastError: null },
      {
        kind: "citeladder",
        ref: "unknown_project",
        state: "attention",
        lastSyncAt: null,
        lastError: "CiteLadder project unknown_project is unknown or has no completed run yet",
      },
      {
        kind: "ga4",
        ref: "properties/300000001",
        state: "attention",
        lastSyncAt: null,
        lastError: "No GA4 AI referral sessions in the warehouse yet",
      },
      {
        kind: "listmonk",
        ref: "client:demo",
        state: "attention",
        lastSyncAt: null,
        lastError: "LISTMONK_BASE_URL must be an http(s) URL",
      },
      { kind: "meta_ads", ref: "act_100000000001", state: "healthy", lastSyncAt: TEST_NOW, lastError: null },
      {
        kind: "shopify",
        ref: "demo-home-textiles.myshopify.com",
        state: "healthy",
        lastSyncAt: new Date("2026-11-29T18:30:00Z"),
        lastError: null,
      },
      {
        kind: "twenty",
        ref: "workspace",
        state: "off",
        lastSyncAt: null,
        lastError: `Not configured: set TWENTY_BASE_URL and TWENTY_API_KEY_${demo.clientId.toUpperCase()}`,
      },
    ]);
    const other = await clientConnections(db, otherId);
    expect(other.rows.map((row) => [row.state, row.lastSyncAt])).toEqual([["off", null]]);
  });

  it("keeps the last good check time when a connection goes stale, and survives a probe that throws", async () => {
    const db = demo.database.db;
    const later = new Date(TEST_NOW.getTime() + 30 * 86_400_000);
    const throwing: ConnectionProbe = (target) =>
      target.kind === "citeladder"
        ? Promise.reject(new Error("socket hang up"))
        : Promise.resolve({ kind: "ok", detail: "" });
    await checkConnections({ db, probe: throwing, now: () => later }, demo.clientId);
    const stale = connectionProbeFromEnv(envFor(demo.clientId), {
      db,
      settings: { ...settings, now: () => later },
      contactKeySecret: "x".repeat(16),
    });
    expect(
      await stale({ clientId: demo.clientId, kind: "shopify", externalRef: "s", timeZone: "Asia/Kolkata" }),
    ).toEqual({
      kind: "down",
      reason: expect.stringMatching(/^Shopify orders last arrived for 2026-1[12]-\d\d$/),
    });
    const rows = (await clientConnections(db, demo.clientId)).rows;
    const demoProject = rows.find((row) => row.externalRef === "demo_home_textiles");
    expect(demoProject).toMatchObject({ state: "attention", lastSyncAt: TEST_NOW, lastError: "socket hang up" });
  });

  it("refuses a Meta connection whose account differs from the worker's, or a token without its account", async () => {
    const db = demo.database.db;
    const env = envFor(demo.clientId);
    const target = {
      clientId: demo.clientId,
      kind: "meta_ads" as const,
      externalRef: "act_999",
      timeZone: "Asia/Kolkata",
    };
    const probe = connectionProbeFromEnv(env, { db, settings, contactKeySecret: "x".repeat(16) });
    expect(await probe(target)).toEqual({
      kind: "down",
      reason: `This connection is act_999 but META_AD_ACCOUNT_${demo.clientId.toUpperCase()} is act_100000000001`,
    });
    const tokenOnly = connectionProbeFromEnv(
      { ...env, [`META_AD_ACCOUNT_${demo.clientId.toUpperCase()}`]: "" },
      { db, settings, contactKeySecret: "x".repeat(16) },
    );
    expect(await tokenOnly(target)).toEqual({
      kind: "down",
      reason: `Set META_GRAPH_BASE_URL and META_AD_ACCOUNT_${demo.clientId.toUpperCase()} for this Meta token`,
    });
  });

  it("checks Flipkart through the Seller API and report uploads by the newest imported period", async () => {
    const db = demo.database.db;
    const suffix = demo.clientId.toUpperCase();
    const target = (kind: "flipkart_seller" | "report_upload", externalRef: string) => ({
      clientId: demo.clientId,
      kind,
      externalRef,
      timeZone: "Asia/Kolkata",
    });
    const bare = connectionProbeFromEnv({}, { db, settings, contactKeySecret: "x".repeat(16) });
    expect(await bare(target("flipkart_seller", "seller-1"))).toEqual({
      kind: "not_configured",
      reason: `Not configured: set FLIPKART_APP_ID_${suffix} and FLIPKART_CLIENT_SECRET_${suffix}`,
    });
    const probe = connectionProbeFromEnv(
      {
        FLIPKART_API_BASE: `${ORIGIN}/flipkart`,
        [`FLIPKART_APP_ID_${suffix}`]: "app",
        [`FLIPKART_CLIENT_SECRET_${suffix}`]: "secret",
      },
      { db, settings, contactKeySecret: "x".repeat(16) },
    );
    expect(await probe(target("flipkart_seller", "seller-1"))).toMatchObject({ kind: "ok" });
    expect(await probe(target("report_upload", "walmart"))).toEqual({
      kind: "down",
      reason: `"walmart" is not a channel with report uploads`,
    });
    expect(await probe(target("report_upload", "zepto"))).toEqual({
      kind: "down",
      reason: "No zepto report imported yet",
    });
    await importReport(db, {
      clientId: demo.clientId,
      channel: "zepto",
      reportType: "sales_daily",
      periodFrom: "2026-11-01",
      periodTo: "2026-11-08",
      csv: "Date,SKU Number,City,Units Sold,GMV\n2026-11-02,ZEPTO-DHT-00005,Pune,1,799\n",
      uploadedBy: "test",
    });
    expect(await probe(target("report_upload", "Zepto"))).toEqual({
      kind: "fresh",
      detail: "zepto reports up to 2026-11-07",
      dataAt: new Date("2026-11-07T00:00:00+05:30"),
    });
  });

  it("bounds a long error to the external text limit on a character boundary", () => {
    const long = "é".repeat(LIMITS.externalTextBytes);
    const bounded = boundedError(long) ?? "";
    expect(Buffer.byteLength(bounded)).toBe(LIMITS.externalTextBytes);
    expect(bounded).toBe("é".repeat(LIMITS.externalTextBytes / 2));
    expect(boundedError("short")).toBe("short");
  });

  it("runs as the check_connections job for one client", async () => {
    const deps = { ...demoDeps(demo), enqueue: () => Promise.resolve(), followUp: () => Promise.resolve() };
    const counts = await runJob(deps, {
      name: "check_connections",
      id: "check_connections-test",
      payload: { clientId: otherId },
      retried: false,
    });
    expect(counts).toEqual({ healthy: 0, attention: 0, off: 1, unchecked: 0 });
  });

  it("leaves the demo fixture client's seeded states alone", async () => {
    const db = demo.database.db;
    const before = (await clientConnections(db, demo.clientId)).rows;
    const writers = writerSourcesFromEnv(envFor(demo.clientId), {
      db,
      box: null,
      settings,
      contactKeySecret: "x".repeat(16),
      fixtureClient: (clientId) => clientId === demo.clientId,
    });
    const counts = await checkConnections({ db, probe: writers.connectionProbe, now: () => TEST_NOW }, demo.clientId);
    expect(counts).toEqual({ healthy: 0, attention: 0, off: 0, unchecked: WIZARD.length });
    expect((await clientConnections(db, demo.clientId)).rows).toEqual(before);
  });
});

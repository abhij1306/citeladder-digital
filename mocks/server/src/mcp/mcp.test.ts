import type { AddressInfo } from "node:net";
import { serve, type ServerType } from "@hono/node-server";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../app.ts";
import { loadSeedDataset } from "../dataset.ts";
import { sumBy } from "../platform.ts";
import { createStore } from "../store.ts";
import { PLATFORM_MCP_SERVERS, type PlatformMcpServer } from "@citeladder/core";

const seed = loadSeedDataset();
const NOVEMBER = { start_date: "2026-11-01", end_date: "2026-11-30" };

const EXPECTED_TOOLS: Readonly<Record<PlatformMcpServer, readonly string[]>> = {
  "google-ads": ["google_ads.campaign_performance", "google_ads.impression_share", "google_ads.search_terms"],
  "meta-ads": ["meta_ads.campaign_insights", "meta_ads.creative_insights"],
  ga4: ["ga4.landing_pages", "ga4.sessions_by_source"],
  citeladder: ["citeladder.objections", "citeladder.sources", "citeladder.visibility"],
};

let base = "";
let server: ServerType | undefined;

beforeAll(async () => {
  const app = createApp(createStore({ scenario: "default" }));
  server = await new Promise<ServerType>((resolve) => {
    const started = serve({ fetch: app.fetch, port: 0, hostname: "127.0.0.1" }, () => resolve(started));
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => new Promise<void>((resolve) => (server === undefined ? resolve() : server.close(() => resolve()))));

async function connect(name: PlatformMcpServer): Promise<Client> {
  const client = new Client({ name: "mock-mcp-test", version: "0.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${base}/mcp/${name}`), {
      requestInit: { headers: { authorization: "Bearer test" } },
    }),
  );
  return client;
}

async function call(name: PlatformMcpServer, tool: string, args: Record<string, unknown>) {
  const client = await connect(name);
  try {
    return await client.callTool({ name: tool, arguments: args });
  } finally {
    await client.close();
  }
}

describe("mock MCP servers", () => {
  it.each(PLATFORM_MCP_SERVERS)("lists the read tools of %s, all read-only", async (name) => {
    const client = await connect(name);
    const { tools } = await client.listTools();
    await client.close();
    expect(tools.map((tool) => tool.name).toSorted()).toEqual(EXPECTED_TOOLS[name]);
    expect(tools.every((tool) => tool.annotations?.readOnlyHint === true)).toBe(true);
  });

  it("refuses a request without a bearer token", async () => {
    const response = await fetch(`${base}/mcp/ga4`, { method: "POST", body: "{}" });
    expect(response.status).toBe(401);
  });

  it("totals Google Ads campaigns and averages lost impression share", async () => {
    const performance = await call("google-ads", "google_ads.campaign_performance", NOVEMBER);
    expect(performance.isError).toBeFalsy();
    expect(performance.structuredContent).toMatchObject({
      window: NOVEMBER,
      total_rows: seed.googleAds.campaigns.length,
      truncated: false,
    });
    const spend = sumBy(
      (performance.structuredContent as { campaigns: { spend_paise: number }[] }).campaigns,
      (row) => row.spend_paise,
    );
    expect(spend).toBe(sumBy(seed.googleAds.adDaily, (row) => row.spendPaise));

    const share = await call("google-ads", "google_ads.impression_share", { ...NOVEMBER, campaign_id: "5000000001" });
    expect(share.structuredContent).toMatchObject({
      campaigns: [{ campaign_id: "5000000001", lost_budget: 0.24, days_measured: 2 }],
      total_rows: 1,
    });

    const terms = await call("google-ads", "google_ads.search_terms", { ...NOVEMBER, limit: 1 });
    expect(terms.structuredContent).toMatchObject({ total_rows: seed.googleAds.searchTerms.length, truncated: true });
  });

  it("totals Meta campaigns and creatives with spend shares", async () => {
    const campaigns = await call("meta-ads", "meta_ads.campaign_insights", NOVEMBER);
    const rows = (campaigns.structuredContent as { campaigns: { purchases: number }[] }).campaigns;
    expect(sumBy(rows, (row) => row.purchases)).toBe(sumBy(seed.meta.insights, (row) => row.purchases));

    const creatives = await call("meta-ads", "meta_ads.creative_insights", NOVEMBER);
    const content = creatives.structuredContent as { split_date: string; creatives: { spend_share: number | null }[] };
    expect(content.split_date).toBe("2026-11-16");
    expect(sumBy(content.creatives, (row) => row.spend_share ?? 0)).toBeCloseTo(1, 3);
  });

  it("groups GA4 sessions by source and landing page", async () => {
    const sources = await call("ga4", "ga4.sessions_by_source", NOVEMBER);
    const pages = await call("ga4", "ga4.landing_pages", NOVEMBER);
    const total = sumBy(seed.ga4.daily, (row) => row.sessions);
    const sessions = (content: unknown, key: "sources" | "landing_pages") =>
      sumBy((content as Record<typeof key, { sessions: number }[]>)[key], (row) => row.sessions);
    expect(sessions(sources.structuredContent, "sources")).toBe(total);
    expect(sessions(pages.structuredContent, "landing_pages")).toBe(total);
  });

  it("reads the latest CiteLadder run unless a week is named", async () => {
    const visibility = await call("citeladder", "citeladder.visibility", { limit: 1 });
    expect(visibility.structuredContent).toMatchObject({ week: "2026-11-30", total_rows: 4, truncated: true });
    const sources = await call("citeladder", "citeladder.sources", { week: "2026-11-23" });
    expect(sources.structuredContent).toMatchObject({ week: "2026-11-23" });
    const objections = await call("citeladder", "citeladder.objections", {});
    expect(objections.isError).toBeFalsy();
    const missing = await call("citeladder", "citeladder.visibility", { week: "2020-01-06" });
    expect(missing.isError).toBe(true);
  });

  it("rejects an inverted window with a reason", async () => {
    const result = await call("ga4", "ga4.landing_pages", { start_date: "2026-11-30", end_date: "2026-11-01" });
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toEqual({ error: "start_date must be on or before end_date" });
  });
});

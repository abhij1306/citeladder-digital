import type { AddressInfo } from "node:net";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import { createLogger, PLATFORM_MCP_SERVERS, PLATFORM_TOOLS, type PlatformMcpServer } from "@citeladder/core";
import { signRunToken, type RunContext } from "@citeladder/mcp-host";
import { createApp } from "@citeladder/mocks-server";
import { serve, type ServerType } from "@hono/node-server";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createGatewayFetch, platformMcpPath } from "./gateway.ts";
import { googleTokens } from "@citeladder/adapters/google-oauth";
import { createRateLimiter, scrubPersonalData, type RateLimiter } from "./host.ts";
import type { Settings } from "./settings.ts";

const secret = "g".repeat(32);
const lines: string[] = [];
const logger = createLogger("test", (line) => lines.push(line));
const NOVEMBER = { start_date: "2026-11-01", end_date: "2026-11-30" };
const ARGS: Readonly<Record<string, Record<string, unknown>>> = {
  "citeladder.visibility": {},
  "citeladder.sources": {},
  "citeladder.objections": {},
};

let mocks = "";
let gateway = "";
let upstream: string[] = [];
let limiter: RateLimiter = { take: () => true };
const servers: ServerType[] = [];

function listen(fetch: (request: Request) => Response | Promise<Response>): Promise<string> {
  return new Promise((resolve) => {
    const server = serve({ fetch, port: 0, hostname: "127.0.0.1" }, () =>
      resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`),
    );
    servers.push(server);
  });
}

function clientSettings(suffix: string, accounts: { google: string; meta: string; ga4: string; project: string }) {
  return {
    [`GOOGLE_ADS_CUSTOMER_ID_${suffix}`]: accounts.google,
    [`GOOGLE_ADS_REFRESH_TOKEN_${suffix}`]: `refresh-${suffix}`,
    [`META_ACCESS_TOKEN_${suffix}`]: `meta-${suffix}`,
    [`META_AD_ACCOUNT_${suffix}`]: `act_${accounts.meta}`,
    [`GA4_PROPERTY_ID_${suffix}`]: accounts.ga4,
    [`GA4_REFRESH_TOKEN_${suffix}`]: `refresh-ga4-${suffix}`,
    [`CITELADDER_PROJECT_ID_${suffix}`]: accounts.project,
  };
}

const SERVICE_KEY = JSON.stringify({
  type: "service_account",
  client_email: "reader@agency.iam.gserviceaccount.com",
  private_key: generateKeyPairSync("rsa", {
    modulusLength: 2048,
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
    publicKeyEncoding: { type: "spki", format: "pem" },
  }).privateKey,
});

function settings(): Settings {
  return {
    GOOGLE_ADS_API_BASE: `${mocks}/google-ads/v26`,
    GOOGLE_ADS_DEVELOPER_TOKEN: "dev-token",
    GOOGLE_ADS_CLIENT_ID: "client",
    GOOGLE_ADS_CLIENT_SECRET: "client-secret",
    GOOGLE_OAUTH_TOKEN_URL: `${mocks}/google/oauth2/token`,
    GA4_API_BASE: `${mocks}/ga4/v1beta`,
    GA4_CLIENT_ID: "client",
    GA4_CLIENT_SECRET: "client-secret",
    META_GRAPH_BASE_URL: `${mocks}/meta/v27.0`,
    CITELADDER_API_BASE: `${mocks}/citeladder`,
    CITELADDER_API_TOKEN: "cl-token",
    ...clientSettings("ACME", {
      google: "1234567890",
      meta: "100000000001",
      ga4: "300000001",
      project: "demo_home_textiles",
    }),
    ...clientSettings("BRAVO", {
      google: "5550000001",
      meta: "555000000002",
      ga4: "555000003",
      project: "bravo_project",
    }),
    GOOGLE_ADS_CUSTOMER_ID_ECHO: "123-456-7890",
    GOOGLE_ADS_LOGIN_CUSTOMER_ID_ECHO: "",
    GOOGLE_ADS_SERVICE_ACCOUNT_ECHO: SERVICE_KEY,
    ...clientSettings("DELTA", { google: "12/34", meta: "12a", ga4: "properties/x1", project: "delta" }),
  };
}

function runFor(clientId: string, ttlSeconds = 600): RunContext {
  return { clientId, runId: randomUUID(), expiresAt: Math.floor(Date.now() / 1000) + ttlSeconds };
}

type Result = { readonly isError: boolean; readonly content: Record<string, unknown> };

async function connectTo(base: string, input: { readonly path: string; readonly token: string }): Promise<Client> {
  const client = new Client({ name: "gateway-test", version: "0.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${base}${input.path}`), {
      requestInit: { headers: { authorization: `Bearer ${input.token}` } },
    }),
  );
  return client;
}

async function call(
  server: PlatformMcpServer,
  input: {
    readonly run?: RunContext;
    readonly base?: string;
    readonly tool: string;
    readonly args?: Record<string, unknown>;
  },
): Promise<Result> {
  const base = input.base ?? gateway;
  const path = base === gateway ? platformMcpPath(server) : `/mcp/${server}`;
  const client = await connectTo(base, { path, token: signRunToken(input.run ?? runFor("acme"), secret) });
  try {
    const result = await client.callTool({ name: input.tool, arguments: input.args ?? ARGS[input.tool] ?? NOVEMBER });
    return { isError: result.isError === true, content: (result.structuredContent ?? {}) as Record<string, unknown> };
  } finally {
    await client.close();
  }
}

function normalized(value: unknown): unknown {
  if (Array.isArray(value))
    return value.map(normalized).toSorted((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, normalized(item)]));
  }
  return value;
}

beforeAll(async () => {
  mocks = await listen(createApp().fetch);
  const recording = (url: string, init?: RequestInit) => {
    upstream.push(url);
    return fetch(url, init);
  };
  gateway = await listen(
    createGatewayFetch({
      secret,
      deps: {
        settings: () => Promise.resolve(settings()),
        http: { fetch: recording, logger, retry: { attempts: 1, baseDelayMs: 1, sleep: () => Promise.resolve() } },
        tokens: googleTokens(),
        limiter: { take: (key) => limiter.take(key) },
        logger,
      },
    }),
  );
});

afterAll(() => Promise.all(servers.map((server) => new Promise<void>((resolve) => server.close(() => resolve())))));

beforeEach(() => {
  upstream = [];
  limiter = { take: () => true };
  lines.length = 0;
});

describe("run tokens", () => {
  it("answers health and refuses missing, forged and expired tokens", async () => {
    expect((await fetch(`${gateway}/health`)).status).toBe(200);
    expect((await fetch(`${gateway}/unknown/mcp`, { method: "POST" })).status).toBe(404);
    const path = `${gateway}${platformMcpPath("google-ads")}`;
    const tokens = ["", signRunToken(runFor("acme"), "x".repeat(32)), signRunToken(runFor("acme", -10), secret)];
    for (const token of tokens) {
      const response = await fetch(path, { method: "POST", body: "{}", headers: { authorization: `Bearer ${token}` } });
      expect(response.status).toBe(401);
    }
    expect(upstream).toEqual([]);
  });
});

describe("tools", () => {
  it.each(PLATFORM_MCP_SERVERS)(
    "lists the same read-only tools as the mock %s server, with no account input",
    async (server) => {
      const client = await connectTo(gateway, {
        path: platformMcpPath(server),
        token: signRunToken(runFor("acme"), secret),
      });
      const { tools } = await client.listTools();
      await client.close();
      const expected = Object.entries(PLATFORM_TOOLS).filter(([, tool]) => tool.server === server);
      expect(tools.map((tool) => tool.name).sort()).toEqual(expected.map(([name]) => name).sort());
      for (const tool of tools) {
        expect(tool.annotations?.readOnlyHint, tool.name).toBe(true);
        const fields = Object.keys(tool.inputSchema.properties ?? {});
        expect(
          fields.some((field) => /client|customer|account|property|project/.test(field)),
          tool.name,
        ).toBe(false);
      }
    },
  );

  it.each(Object.entries(PLATFORM_TOOLS))(
    "%s reads the platform API and answers like the mock MCP server",
    async (tool, spec) => {
      const [viaGateway, viaMock] = await Promise.all([
        call(spec.server, { tool }),
        call(spec.server, { tool, base: mocks }),
      ]);
      expect(viaGateway.isError).toBe(false);
      expect(normalized(viaGateway.content)).toEqual(normalized(viaMock.content));
    },
  );

  it("logs every call with client, run, tool and row count", async () => {
    const run = runFor("acme");
    await call("ga4", { run, tool: "ga4.landing_pages" });
    const audit = lines
      .map((line) => JSON.parse(line) as Record<string, unknown>)
      .find((entry) => entry["message"] === "platform tool");
    expect(audit).toMatchObject({ client: "acme", run: run.runId, tool: "ga4.landing_pages", outcome: "ok" });
    expect(typeof audit?.["rows"]).toBe("number");
  });

  it("refreshes a Google token once and reuses it", async () => {
    await call("google-ads", { tool: "google_ads.search_terms" });
    await call("google-ads", { tool: "google_ads.impression_share" });
    expect(upstream.filter((url) => url.endsWith("/google/oauth2/token")).length).toBeLessThanOrEqual(1);
  });

  it("refuses a bad window or campaign id before calling the platform", async () => {
    const reversed = await call("meta-ads", {
      tool: "meta_ads.campaign_insights",
      args: { start_date: "2026-11-30", end_date: "2026-11-01" },
    });
    const badId = await call("google-ads", {
      tool: "google_ads.search_terms",
      args: { ...NOVEMBER, campaign_id: "1 OR 1=1" },
    });
    expect(reversed.content).toMatchObject({ code: "invalid_input" });
    expect(badId.content).toMatchObject({ code: "invalid_input" });
    expect(upstream.filter((url) => !url.endsWith("/token"))).toEqual([]);
  });
});

describe("client scoping", () => {
  it("reads only the run's own accounts, whatever the agent passes", async () => {
    const results = await Promise.all([
      call("google-ads", {
        run: runFor("bravo"),
        tool: "google_ads.campaign_performance",
        args: { ...NOVEMBER, customer_id: "1234567890" },
      }),
      call("meta-ads", { run: runFor("bravo"), tool: "meta_ads.campaign_insights" }),
      call("ga4", { run: runFor("bravo"), tool: "ga4.sessions_by_source" }),
      call("citeladder", { run: runFor("bravo"), tool: "citeladder.visibility" }),
    ]);
    for (const result of results) {
      expect(result.isError).toBe(true);
      expect(["upstream_error", "no_data"]).toContain(result.content["code"]);
      expect(JSON.stringify(result.content)).not.toMatch(/campaign_id|topic/);
    }
    const reads = upstream.filter((url) => !url.endsWith("/token"));
    expect(reads.length).toBeGreaterThan(0);
    for (const url of reads) {
      expect(url).toMatch(/5550000001|act_555000000002|555000003|bravo_project/);
      expect(url).not.toMatch(/1234567890|100000000001|300000001|demo_home_textiles/);
    }
  });

  it("signs in to Google Ads with a client's own service account", async () => {
    const result = await call("google-ads", { run: runFor("echo"), tool: "google_ads.campaign_performance" });
    expect(result.isError).toBe(false);
    expect(upstream.some((url) => url.includes("/customers/1234567890/"))).toBe(true);
  });

  it("answers not connected for a client without settings and never calls the platform", async () => {
    for (const [server, tool] of [
      ["google-ads", "google_ads.campaign_performance"],
      ["meta-ads", "meta_ads.creative_insights"],
      ["ga4", "ga4.landing_pages"],
      ["citeladder", "citeladder.objections"],
    ] as const) {
      const result = await call(server, { run: runFor("charlie"), tool });
      expect(result.isError, tool).toBe(true);
      expect(result.content, tool).toMatchObject({ code: "not_connected" });
    }
    expect(upstream).toEqual([]);
  });

  it("treats malformed account ids as not connected or a clear error, never a crash", async () => {
    const results = await Promise.all([
      call("google-ads", { run: runFor("delta"), tool: "google_ads.campaign_performance" }),
      call("meta-ads", { run: runFor("delta"), tool: "meta_ads.campaign_insights" }),
      call("ga4", { run: runFor("delta"), tool: "ga4.landing_pages" }),
    ]);
    expect(results.map((result) => result.content["code"])).toEqual([
      "not_connected",
      "upstream_error",
      "not_connected",
    ]);
    expect(upstream.filter((url) => !url.endsWith("/token"))).toEqual([]);
  });

  it("limits calls per client and platform", async () => {
    limiter = createRateLimiter({ limit: 1, windowMs: 60_000 });
    const first = await call("citeladder", { tool: "citeladder.visibility" });
    const second = await call("citeladder", { tool: "citeladder.visibility" });
    const other = await call("citeladder", { run: runFor("charlie"), tool: "citeladder.visibility" });
    expect(first.isError).toBe(false);
    expect(second.content).toMatchObject({ code: "rate_limited" });
    expect(other.content).toMatchObject({ code: "not_connected" });
  });
});

describe("personal data", () => {
  it("redacts emails and phone numbers from free text but keeps ids", () => {
    expect(
      scrubPersonalData({
        campaign_id: "12345678901",
        terms: [{ search_term: "call 98765 43210 or a.b@example.com", spend_paise: 10 }],
      }),
    ).toEqual({
      campaign_id: "12345678901",
      terms: [{ search_term: "call [redacted] or [redacted]", spend_paise: 10 }],
    });
  });
});

import { createLogger } from "@citeladder/core";
import { createApp } from "@citeladder/mocks-server";
import { describe, expect, it } from "vitest";
import { collect } from "../kit/index.ts";
import { NO_WAIT } from "../kit/testing.ts";
import {
  flipkartCredentialsFromEnv,
  flipkartHealth,
  flipkartHttp,
  flipkartListings,
  flipkartOrderLines,
  type FlipkartCredentials,
} from "./adapter.ts";

const ORIGIN = "http://mocks.test";
const ENV = {
  FLIPKART_API_BASE: `${ORIGIN}/flipkart`,
  FLIPKART_APP_ID_DEMO_HOME_TEXTILES: "app-id",
  FLIPKART_CLIENT_SECRET_DEMO_HOME_TEXTILES: "app-secret",
};
const NOVEMBER = { from: new Date("2026-11-01T00:00:00+05:30"), to: new Date("2026-12-01T00:00:00+05:30") };

async function setup(scenario = "default") {
  const app = createApp();
  await app.request(`${ORIGIN}/_admin/scenario/${scenario}`, { method: "POST" });
  const requests: { method: string; path: string; auth: string | null; status: number }[] = [];
  const settings = {
    fetch: async (url: string, init?: RequestInit) => {
      const response = await app.request(url, init);
      const parsed = new URL(url);
      requests.push({
        method: init?.method ?? "GET",
        path: parsed.pathname,
        auth: new Headers(init?.headers).get("authorization"),
        status: response.status,
      });
      return response;
    },
    logger: createLogger("flipkart-test", () => undefined),
    retry: NO_WAIT,
  };
  return { settings, requests };
}

function credentials(): FlipkartCredentials {
  const value = flipkartCredentialsFromEnv(ENV, "demo_home_textiles");
  if (value === null) throw new Error("not configured");
  return value;
}

describe("Flipkart Seller adapter contract (mock Seller API)", () => {
  it("is not configured without the client's app id and secret, and defaults to the real API base", () => {
    expect(flipkartCredentialsFromEnv({ FLIPKART_APP_ID_DEMO_HOME_TEXTILES: "id" }, "demo_home_textiles")).toBeNull();
    expect(
      flipkartCredentialsFromEnv({ FLIPKART_APP_ID_ACME: "id", FLIPKART_CLIENT_SECRET_ACME: "secret" }, "acme"),
    ).toEqual({ baseUrl: "https://api.flipkart.net", appId: "id", appSecret: "secret" });
  });

  it("gets a token with the app's basic credentials and pages through seller-fulfilled orders", async () => {
    const { settings, requests } = await setup();
    const http = await flipkartHttp(credentials(), settings);
    const lines = await collect(flipkartOrderLines({ http }, NOVEMBER));
    expect(lines).toHaveLength(92);
    expect(new Set(lines.map((line) => line.orderItemId)).size).toBe(92);
    expect(lines.filter((line) => line.status === "cancelled")).toHaveLength(3);
    const first = lines[0];
    expect(first).toMatchObject({ status: "delivered", quantity: expect.any(Number) as unknown });
    expect(Object.keys(first ?? {}).sort()).toEqual([
      "fsn",
      "orderId",
      "orderItemId",
      "orderedAt",
      "quantity",
      "sellingPricePaise",
      "sku",
      "status",
    ]);
    expect(requests[0]).toEqual({
      method: "GET",
      path: "/flipkart/oauth-service/oauth/token",
      auth: `Basic ${Buffer.from("app-id:app-secret").toString("base64")}`,
      status: 200,
    });
    expect(requests.slice(1).every((request) => request.auth === "Bearer mock-flipkart-token")).toBe(true);
    expect(requests.filter((request) => request.method === "GET" && request.path.endsWith("/filter/"))).toHaveLength(4);
  });

  it("reads listing price, MRP and stock in batches of ten SKUs, skipping unknown SKUs", async () => {
    const { settings, requests } = await setup();
    const http = await flipkartHttp(credentials(), settings);
    const skus = Array.from({ length: 9 }, (_, at) => String(8_000_000_101 + at));
    const listings = await flipkartListings({ http }, [...skus, "unknown-1", "unknown-2", skus[0] ?? ""]);
    expect(requests.filter((request) => request.path.startsWith("/flipkart/sellers/listings/v3/"))).toHaveLength(2);
    expect(listings.find((listing) => listing.sku === "8000000105")).toEqual({
      sku: "8000000105",
      fsn: "BDCFDHT000000005",
      pricePaise: 169_900,
      mrpPaise: expect.any(Number) as unknown,
      stock: 40,
      status: "active",
    });
    expect(listings.find((listing) => listing.sku === "8000000106")).toMatchObject({
      stock: 0,
      status: "out_of_stock",
    });
    expect(listings.some((listing) => listing.sku.startsWith("unknown"))).toBe(false);
  });

  it("retries a throttled call and reports health", async () => {
    const { settings, requests } = await setup("throttled");
    expect(await flipkartHealth(credentials(), { settings, now: NOVEMBER.to, timeZone: "Asia/Kolkata" })).toMatchObject(
      {
        kind: "ok",
      },
    );
    expect(requests[0]?.status).toBe(429);
  });

  it("reports bad credentials as down", async () => {
    const { settings } = await setup();
    const result = await flipkartHealth(
      { ...credentials(), baseUrl: `${ORIGIN}/nowhere` },
      { settings, now: NOVEMBER.to, timeZone: "Asia/Kolkata" },
    );
    expect(result.kind).toBe("down");
  });
});

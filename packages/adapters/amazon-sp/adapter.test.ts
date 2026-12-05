import { createLogger } from "@citeladder/core";
import { createApp } from "@citeladder/mocks-server";
import { describe, expect, it } from "vitest";
import { NO_WAIT } from "../kit/testing.ts";
import {
  amazonSpCredentialsFromEnv,
  amazonSpHealth,
  catalogItem,
  listInventory,
  listListings,
  listOrders,
  listSettlements,
  openAmazonSp,
  orderItems,
  settlementEvents,
  type AmazonSpConfig,
} from "./adapter.ts";

const ORIGIN = "http://mocks.test";
const SELLER = "A2DEMOSELLER01";
const ENV = {
  AMAZON_SP_API_BASE: `${ORIGIN}/amazon-sp`,
  AMAZON_SP_LWA_URL: `${ORIGIN}/amazon-sp/auth/o2/token`,
  AMAZON_SP_CLIENT_ID: "amzn1.application-oa2-client.test",
  AMAZON_SP_CLIENT_SECRET: "test-secret",
  AMAZON_SP_REFRESH_TOKEN_DEMO: "Atzr|test-refresh",
};
const NOVEMBER = new Date("2026-10-31T18:30:00Z");

type Seen = { readonly method: string; readonly url: URL; readonly headers: Headers; readonly body: string };

async function setup(scenario = "demo", throttled: string | null = null) {
  const app = createApp();
  let throttle = throttled;
  await app.request(`/_admin/scenario/${scenario}`, { method: "POST" });
  const seen: Seen[] = [];
  const settings = {
    fetch: async (url: string, init?: RequestInit) => {
      seen.push({
        method: init?.method ?? "GET",
        url: new URL(url),
        headers: new Headers(init?.headers),
        body: typeof init?.body === "string" ? init.body : "",
      });
      if (throttle !== null && new URL(url).pathname === throttle) {
        throttle = null;
        return new Response(JSON.stringify({ errors: [{ code: "QuotaExceeded", message: "throttled" }] }), {
          status: 429,
        });
      }
      return app.request(url, init);
    },
    logger: createLogger("amazon-sp-test", () => undefined),
    retry: NO_WAIT,
  };
  const credentials = amazonSpCredentialsFromEnv(ENV, "demo");
  if (credentials === null) throw new Error("not configured");
  const cfg = await openAmazonSp(credentials, { sellerId: SELLER, settings });
  return { cfg, seen, app };
}

async function allOrders(cfg: AmazonSpConfig) {
  const orders = await listOrders(cfg, NOVEMBER);
  return { orders, items: await orderItems(cfg, orders[0]?.orderId ?? "") };
}

describe("Amazon SP-API adapter contract (mock SP-API)", () => {
  it("refuses plain http outside local and test hosts", () => {
    expect(() =>
      amazonSpCredentialsFromEnv({ ...ENV, AMAZON_SP_LWA_URL: "http://api.amazon.com/auth/o2/token" }, "demo"),
    ).toThrow("AMAZON_SP_LWA_URL must use https");
  });

  it("is not configured without the API base, the app credentials or the client's refresh token", () => {
    expect(amazonSpCredentialsFromEnv({ ...ENV, AMAZON_SP_REFRESH_TOKEN_DEMO: "" }, "demo")).toBeNull();
    expect(amazonSpCredentialsFromEnv({ ...ENV, AMAZON_SP_API_BASE: undefined }, "demo")).toBeNull();
    expect(amazonSpCredentialsFromEnv(ENV, "demo")).toMatchObject({
      marketplaceId: "A21TJRUUN4KGV",
      refreshToken: "Atzr|test-refresh",
    });
    expect(() => amazonSpCredentialsFromEnv({ ...ENV, AMAZON_SP_API_BASE: "ftp://x" }, "demo")).toThrow(
      "AMAZON_SP_API_BASE must be an http(s) URL",
    );
  });

  it("exchanges the refresh token with LWA, then sends the access token on every read", async () => {
    const { cfg, seen } = await setup();
    expect(await amazonSpHealth(cfg)).toEqual({ kind: "ok", detail: `seller ${SELLER}: selling in IN` });
    const [token, participations] = seen;
    expect(token?.url.pathname).toBe("/amazon-sp/auth/o2/token");
    expect(new URLSearchParams(token?.body).get("grant_type")).toBe("refresh_token");
    expect(participations?.headers.get("x-amz-access-token")).toMatch(/^Atza\|/);
  });

  it("reads orders and order items without buyer data and never asks for restricted data", async () => {
    const { cfg, seen } = await setup();
    const { orders, items } = await allOrders(cfg);
    expect(orders).toHaveLength(187);
    expect(orders[0]).toEqual({
      orderId: expect.stringMatching(/^403-\d{7}-\d{7}$/),
      purchasedAt: expect.any(Date),
      updatedAt: expect.any(Date),
      status: "Shipped",
      totalPaise: expect.any(Number),
      currency: "INR",
      regionState: expect.any(String),
    });
    expect(items).toEqual([
      {
        orderItemId: expect.any(String),
        asin: expect.stringMatching(/^B0DHT/),
        sellerSku: expect.stringMatching(/^DHT-/),
        qty: 1,
        itemPricePaise: orders[0]?.totalPaise,
      },
    ]);
    expect(JSON.stringify([orders, items])).not.toMatch(/marketplace\.amazon\.in|PostalCode|BuyerInfo/);
    expect(seen.some((call) => call.url.pathname.includes("restrictedDataToken"))).toBe(false);
    expect(seen.some((call) => call.url.searchParams.has("dataElements"))).toBe(false);
  });

  it("follows NextToken pages and reads listings, inventory and catalog images", async () => {
    const { cfg, seen } = await setup();
    const listings = await listListings(cfg);
    expect(listings).toHaveLength(9);
    expect(seen.filter((call) => call.url.pathname.startsWith("/amazon-sp/listings/"))).toHaveLength(2);
    const blanket = listings.find((listing) => listing.title?.includes("AC") === true) ?? listings[0];
    expect(blanket).toMatchObject({ statuses: ["BUYABLE", "DISCOVERABLE"], hasErrors: false, merchantQuantity: null });
    expect(blanket?.pricePaise).toBeGreaterThan(0);
    expect(blanket?.listPricePaise).toBeGreaterThanOrEqual(blanket?.pricePaise ?? 0);
    const inventory = await listInventory(cfg);
    expect(inventory.map((row) => row.fulfillable)).toContain(12);
    expect(await catalogItem(cfg, blanket?.asin ?? "")).toMatchObject({ imageCount: 7 });
  });

  it("reads settlements with shipment fees, refunds, service fees and ad deductions", async () => {
    const { cfg } = await setup();
    const groups = await listSettlements(cfg, NOVEMBER);
    expect(groups.map((group) => group.groupId)).toEqual(["AMZ-STL-2026-11-01", "AMZ-STL-2026-11-16"]);
    const [first, second] = await Promise.all(groups.map((group) => settlementEvents(cfg, group.groupId)));
    expect(first?.shipments[0]?.fees.map((fee) => fee.type)).toEqual([
      "Commission",
      "FixedClosingFee",
      "FBAWeightBasedFee",
      "CommissionTax",
    ]);
    expect(first?.shipments[0]?.fees.every((fee) => fee.paise < 0)).toBe(true);
    expect(first?.serviceFees).toEqual([
      {
        reason: "Subscription fee",
        fees: [
          { type: "Subscription", paise: -49_900 },
          { type: "SubscriptionTax", paise: -8_982 },
        ],
      },
    ]);
    expect(second?.refunds).toHaveLength(1);
    expect(second?.productAds[0]?.paise).toBeLessThan(0);
    expect((first?.shipments.length ?? 0) + (second?.shipments.length ?? 0)).toBe(187);
  });

  it("retries a throttled read and reports a refused token as down", async () => {
    const { cfg, seen } = await setup("demo", "/amazon-sp/orders/v0/orders");
    expect(await listOrders(cfg, NOVEMBER)).toHaveLength(187);
    expect(seen.filter((call) => call.url.pathname === "/amazon-sp/orders/v0/orders")).toHaveLength(3);
    const credentials = amazonSpCredentialsFromEnv(ENV, "demo");
    if (credentials === null) throw new Error("not configured");
    const app = createApp();
    const settings = {
      fetch: async (url: string, init?: RequestInit) => app.request(url, init),
      logger: createLogger("amazon-sp-test", () => undefined),
      retry: NO_WAIT,
    };
    const refused = await openAmazonSp({ ...credentials, clientSecret: "" }, { sellerId: SELLER, settings }).catch(
      (error: unknown) => (error instanceof Error ? error.message : String(error)),
    );
    expect(refused).toBe(`HTTP 400 from ${ENV.AMAZON_SP_LWA_URL}`);
  });
});

import { describe, expect, it } from "vitest";
import { createApp } from "./app.ts";
import { emptyDataset, loadSeedDataset } from "./dataset.ts";
import { AUTH, mockApp } from "./testing.ts";

describe("mock server admin", () => {
  it("reports healthy", async () => {
    const response = await createApp().request("/health");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "ok" });
  });

  it("lists recorded writes in order with their time, filtered by prefix", async () => {
    const { store, call } = mockApp();
    store.record({
      method: "POST",
      path: "/shopify/admin/api/2026-10/webhooks.json",
      body: { webhook: { topic: "orders/create" } },
    });
    store.record({ method: "DELETE", path: "/shopify/admin/api/2026-10/webhooks/900000002.json", body: null });

    expect((await call("/_admin/log")).body).toEqual({
      writes: [
        {
          method: "POST",
          path: "/shopify/admin/api/2026-10/webhooks.json",
          body: { webhook: { topic: "orders/create" } },
          at: "2026-12-01T00:30:00.000Z",
        },
        {
          method: "DELETE",
          path: "/shopify/admin/api/2026-10/webhooks/900000002.json",
          body: null,
          at: "2026-12-01T00:30:00.000Z",
        },
      ],
    });
    expect((await call("/_admin/log?prefix=/shopify/admin/api/2026-10/webhooks/")).body).toMatchObject({
      writes: [{ method: "DELETE" }],
    });
  });

  it("restores the starting scenario and clears writes and changes on reset", async () => {
    const { call, send } = mockApp();
    await send("/shopify/admin/api/2026-10/webhooks.json", {
      headers: AUTH.shopify,
      json: { webhook: { topic: "orders/create", address: "http://n8n.test/hook" } },
    });
    await call("/_admin/scenario/empty", { method: "POST" });

    const reset = await call("/_admin/reset", { method: "POST" });

    expect(reset.body).toEqual({ status: "reset" });
    expect((await call("/_admin/log")).body).toEqual({ writes: [] });
    expect((await call("/_admin/scenario")).body).toEqual({ scenario: "default" });
    expect((await call("/shopify/admin/api/2026-10/webhooks.json", { headers: AUTH.shopify })).body).toEqual({
      webhooks: [],
    });
  });

  it("loads the empty scenario and rejects unknown ones", async () => {
    const { call } = mockApp();
    expect((await call("/_admin/scenario/empty", { method: "POST" })).body).toEqual({
      status: "loaded",
      scenario: "empty",
    });
    expect((await call("/shopify/admin/api/2026-10/orders.json", { headers: AUTH.shopify })).body).toEqual({
      orders: [],
    });
    const unknown = await call("/_admin/scenario/nope", { method: "POST" });
    expect(unknown.status).toBe(404);
  });

  it("serves the generated demo client in the demo scenario", async () => {
    const { call } = mockApp({ store: { scenario: "demo" } });
    const november = new URLSearchParams({
      status: "any",
      created_at_min: "2026-11-01T00:00:00+05:30",
      created_at_max: "2026-11-30T23:59:59+05:30",
    });
    const count = await call(`/shopify/admin/api/2026-10/orders/count.json?${november.toString()}`, {
      headers: AUTH.shopify,
    });
    expect(count.body).toEqual({ count: 406 });
  });

  it("refuses to start on an unknown scenario", () => {
    expect(() => mockApp({ store: { scenario: "throttle" } })).toThrow("unknown scenario throttle");
  });

  it("throttles each platform once in the throttled scenario", async () => {
    const { call } = mockApp({ store: { scenario: "throttled" } });
    const first = await call("/ga4/v1beta/properties/300000001:runReport", { method: "POST", headers: AUTH.bearer });
    expect(first.status).toBe(429);
    expect(first.body).toMatchObject({ error: { code: 429, status: "RESOURCE_EXHAUSTED" } });
    const second = await call("/citeladder/v1/projects/demo_home_textiles/visibility", { headers: AUTH.bearer });
    expect(second.status).toBe(429);
    const retry = await call("/citeladder/v1/projects/demo_home_textiles/visibility", { headers: AUTH.bearer });
    expect(retry.status).toBe(200);
  });

  it("throttles the ads and messaging prefixes once each in their own error shapes", async () => {
    const { call, send } = mockApp({ store: { scenario: "throttled" } });
    const googleAds = await send("/google-ads/v26/customers/1234567890/googleAds:search", {
      headers: AUTH.google,
      json: { query: "SELECT campaign.id FROM campaign" },
    });
    const meta = await call("/meta/v27.0/act_100000000001/campaigns", { headers: AUTH.bearer });
    const whatsapp = await call("/whatsapp/v27.0/200000000001/message_templates", { headers: AUTH.bearer });
    expect([googleAds.status, meta.status, whatsapp.status]).toEqual([429, 429, 429]);
    expect(googleAds.body).toMatchObject({ error: { code: 429, status: "RESOURCE_EXHAUSTED" } });
    expect(meta.body).toMatchObject({ error: { type: "OAuthException", code: 17 } });
    expect(whatsapp.body).toMatchObject({ error: { type: "OAuthException" } });
    const retry = await call("/meta/v27.0/act_100000000001/campaigns", { headers: AUTH.bearer });
    expect(retry.status).toBe(200);
  });

  it("serves a dataset plugged in through the provider seam", async () => {
    const seed = loadSeedDataset();
    const empty = emptyDataset(seed);
    const custom = { ...empty, shopify: { ...empty.shopify, products: seed.shopify.products.slice(1) } };
    const { call } = mockApp({
      store: {
        datasets: new Map([["custom", () => custom]]),
        scenarios: new Map([["custom", { dataset: "custom", faults: [] }]]),
        scenario: "custom",
      },
    });
    const products = await call("/shopify/admin/api/2026-10/products.json", { headers: AUTH.shopify });
    expect(products.body).toMatchObject({ products: [{ id: 8000000002, handle: "cotton-cushion-covers-5" }] });
  });

  it("refuses platform calls without credentials using each platform's error shape", async () => {
    const { call } = mockApp();
    const shopify = await call("/shopify/admin/api/2026-10/orders.json");
    const ga4 = await call("/ga4/v1beta/properties/300000001:runReport", { method: "POST" });
    expect(shopify.status).toBe(401);
    expect(shopify.body).toEqual({ errors: "[API] Invalid API key or access token" });
    expect(ga4.status).toBe(401);
    expect(ga4.body).toMatchObject({ error: { code: 401, status: "UNAUTHENTICATED" } });
  });

  it("refuses ads and messaging calls without credentials", async () => {
    const { call } = mockApp();
    const googleAds = await call("/google-ads/v26/customers/1234567890/googleAds:search", { method: "POST" });
    const meta = await call("/meta/v27.0/act_100000000001/campaigns");
    const whatsapp = await call("/whatsapp/v27.0/200000000001/message_templates");
    expect(googleAds.body).toMatchObject({ error: { code: 401, status: "UNAUTHENTICATED" } });
    expect(meta.body).toMatchObject({ error: { type: "OAuthException", code: 190 } });
    expect(whatsapp.body).toMatchObject({ error: { type: "OAuthException", code: 190 } });
    expect([googleAds.status, meta.status, whatsapp.status]).toEqual([401, 401, 401]);
  });

  it("answers unknown paths with a JSON 404", async () => {
    const response = await createApp().request("/nowhere");
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "not_found", path: "/nowhere" });
  });
});

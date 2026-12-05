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
    store.record({ method: "POST", path: "/meta/v27.0/120000000401/users", body: null });

    expect((await call("/_admin/log")).body).toEqual({
      writes: [
        {
          method: "POST",
          path: "/shopify/admin/api/2026-10/webhooks.json",
          body: { webhook: { topic: "orders/create" } },
          at: "2026-12-01T00:30:00.000Z",
        },
        {
          method: "POST",
          path: "/meta/v27.0/120000000401/users",
          body: null,
          at: "2026-12-01T00:30:00.000Z",
        },
      ],
    });
    expect((await call("/_admin/log?prefix=/meta")).body).toMatchObject({
      writes: [{ path: "/meta/v27.0/120000000401/users" }],
    });
  });

  it("loads the empty scenario, clearing writes and webhooks, and rejects unknown ones", async () => {
    const { store, call, send } = mockApp();
    await send("/shopify/admin/api/2026-10/webhooks.json", {
      headers: AUTH.shopify,
      json: { webhook: { topic: "orders/create", address: "http://n8n.test/hook" } },
    });
    expect(store.state().webhooks).toHaveLength(1);
    expect((await call("/_admin/scenario/empty", { method: "POST" })).body).toEqual({
      status: "loaded",
      scenario: "empty",
    });
    expect((await call("/shopify/admin/api/2026-10/customers.json", { headers: AUTH.shopify })).body).toEqual({
      customers: [],
    });
    expect((await call("/_admin/log")).body).toEqual({ writes: [] });
    expect(store.state().webhooks).toEqual([]);
    const unknown = await call("/_admin/scenario/nope", { method: "POST" });
    expect(unknown.status).toBe(404);
  });

  it("serves the generated demo client in the demo scenario", () => {
    const { store } = mockApp({ store: { scenario: "demo" } });
    expect(store.state().data.shopify.customers).toHaveLength(18_420);
  });

  it("refuses to start on an unknown scenario", () => {
    expect(() => mockApp({ store: { scenario: "throttle" } })).toThrow("unknown scenario throttle");
  });

  it("throttles each platform prefix once in its own error shape in the throttled scenario", async () => {
    const { call, send } = mockApp({ store: { scenario: "throttled" } });
    const shopify = await call("/shopify/admin/api/2026-10/customers.json", { headers: AUTH.shopify });
    const meta = await call("/meta/v27.0/act_100000000001/campaigns", { headers: AUTH.bearer });
    const citeladder = await call("/citeladder/v1/projects/demo_home_textiles/visibility", { headers: AUTH.bearer });
    const ga4 = await call("/ga4/v1beta/properties/300000001:runReport", { method: "POST", headers: AUTH.bearer });
    const googleAds = await send("/google-ads/v26/customers/1234567890/googleAds:search", {
      headers: AUTH.google,
      json: { query: "SELECT campaign.id FROM campaign" },
    });
    expect([shopify.status, meta.status, citeladder.status, ga4.status, googleAds.status]).toEqual([
      429, 429, 429, 429, 429,
    ]);
    expect(meta.body).toMatchObject({ error: { type: "OAuthException", code: 17 } });
    expect(googleAds.body).toMatchObject({ error: { code: 429, status: "RESOURCE_EXHAUSTED" } });
    const retry = await call("/meta/v27.0/act_100000000001/campaigns", { headers: AUTH.bearer });
    expect(retry.status).toBe(200);
  });

  it("serves a dataset plugged in through the provider seam", async () => {
    const seed = loadSeedDataset();
    const empty = emptyDataset(seed);
    const custom = { ...empty, shopify: { ...empty.shopify, customers: seed.shopify.customers.slice(1) } };
    const { call } = mockApp({
      store: {
        datasets: new Map([["custom", () => custom]]),
        scenarios: new Map([["custom", { dataset: "custom", faults: [] }]]),
        scenario: "custom",
      },
    });
    const customers = await call("/shopify/admin/api/2026-10/customers.json", { headers: AUTH.shopify });
    expect(customers.body).toMatchObject({
      customers: seed.shopify.customers.slice(1).map((customer) => ({ id: Number(customer.id) })),
    });
  });

  it("refuses platform calls without credentials using each platform's error shape", async () => {
    const { call } = mockApp();
    const shopify = await call("/shopify/admin/api/2026-10/customers.json");
    const meta = await call("/meta/v27.0/act_100000000001/campaigns");
    const citeladder = await call("/citeladder/v1/projects/demo_home_textiles/visibility");
    const ga4 = await call("/ga4/v1beta/properties/300000001:runReport", { method: "POST" });
    expect([shopify.status, meta.status, citeladder.status, ga4.status]).toEqual([401, 401, 401, 401]);
    expect(ga4.body).toMatchObject({ error: { code: 401, status: "UNAUTHENTICATED" } });
    expect(shopify.body).toEqual({ errors: "[API] Invalid API key or access token" });
    expect(meta.body).toMatchObject({ error: { type: "OAuthException", code: 190 } });
  });

  it("answers unknown paths with a JSON 404", async () => {
    const response = await createApp().request("/nowhere");
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "not_found", path: "/nowhere" });
  });
});

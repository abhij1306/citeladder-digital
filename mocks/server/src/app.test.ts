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
    store.record({ method: "POST", path: "/meta/v27.0/120000000001", body: { status: "PAUSED" } });
    store.record({ method: "POST", path: "/whatsapp/v27.0/200000000002/messages", body: { to: "919000010001" } });

    expect((await call("/_admin/log")).body).toEqual({
      writes: [
        {
          method: "POST",
          path: "/meta/v27.0/120000000001",
          body: { status: "PAUSED" },
          at: "2026-12-01T00:30:00.000Z",
        },
        {
          method: "POST",
          path: "/whatsapp/v27.0/200000000002/messages",
          body: { to: "919000010001" },
          at: "2026-12-01T00:30:00.000Z",
        },
      ],
    });
    expect((await call("/_admin/log?prefix=/meta")).body).toMatchObject({
      writes: [{ path: "/meta/v27.0/120000000001" }],
    });
  });

  it("restores the starting scenario and clears writes and changes on reset", async () => {
    const { call, send } = mockApp();
    await send("/meta/v27.0/120000000001", { headers: AUTH.bearer, json: { status: "PAUSED" } });
    await call("/_admin/scenario/empty", { method: "POST" });

    const reset = await call("/_admin/reset", { method: "POST" });

    expect(reset.body).toEqual({ status: "reset" });
    expect((await call("/_admin/log")).body).toEqual({ writes: [] });
    expect((await call("/_admin/scenario")).body).toEqual({ scenario: "default" });
    expect((await call("/meta/v27.0/120000000001?fields=status", { headers: AUTH.bearer })).body).toEqual({
      id: "120000000001",
      status: "ACTIVE",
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

  it("serves a dataset plugged in through the provider seam", async () => {
    const seed = loadSeedDataset();
    const custom = { ...emptyDataset(seed), whatsapp: { templates: seed.whatsapp.templates.slice(0, 1) } };
    const { call } = mockApp({
      store: {
        datasets: new Map([["custom", () => custom]]),
        scenarios: new Map([["custom", { dataset: "custom", faults: [] }]]),
        scenario: "custom",
      },
    });
    const templates = await call("/whatsapp/v27.0/200000000001/message_templates?fields=name", {
      headers: AUTH.bearer,
    });
    expect(templates.body).toMatchObject({ data: [{ id: "400000000001", name: "abandoned_checkout_reminder" }] });
  });

  it("refuses platform calls without credentials using each platform's error shape", async () => {
    const { call } = mockApp();
    const shopify = await call("/shopify/admin/api/2026-10/orders.json");
    const meta = await call("/meta/v27.0/act_100000000001/campaigns");
    expect(shopify.status).toBe(401);
    expect(shopify.body).toEqual({ errors: "[API] Invalid API key or access token" });
    expect(meta.status).toBe(401);
    expect(meta.body).toMatchObject({ error: { type: "OAuthException", code: 190 } });
  });

  it("answers unknown paths with a JSON 404", async () => {
    const response = await createApp().request("/nowhere");
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "not_found", path: "/nowhere" });
  });
});

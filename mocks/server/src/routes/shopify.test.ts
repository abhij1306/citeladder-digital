import { describe, expect, it } from "vitest";
import { AUTH, mockApp } from "../testing.ts";
import { signWebhook } from "./shopify.ts";

const base = "/shopify/admin/api/2026-10";
const headers = AUTH.shopify;

describe("shopify admin REST mock", () => {
  it("serves customers by id with Shopify field names", async () => {
    const { call } = mockApp();
    const customers = await call(`${base}/customers.json?ids=7000010001`, { headers });
    expect(customers.body).toMatchObject({
      customers: [
        {
          id: 7000010001,
          email_marketing_consent: { state: "subscribed" },
          default_address: { city: "Pune" },
          orders_count: 1,
          total_spent: "12999.00",
        },
      ],
    });
  });

  it("pages customers with a Link header whose page_info keeps the filters", async () => {
    const { call } = mockApp();
    const first = await call(`${base}/customers.json?since_id=1&limit=1`, { headers });
    const link = first.headers.get("link") ?? "";
    const next = new URL(/<([^>]+)>/.exec(link)?.[1] ?? "http://localhost");
    expect(link).toContain('rel="next"');
    const second = await call(`${next.pathname}${next.search}`, { headers });
    expect(second.status).toBe(200);
    expect(second.body).not.toEqual(first.body);
  });

  it("answers malformed bodies and bad list params with 4xx, not 500", async () => {
    const { call } = mockApp();
    const malformed = await call(`${base}/webhooks.json`, {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: "{",
    });
    const badLimit = await call(`${base}/customers.json?limit=500`, { headers });
    expect(malformed.status).toBe(422);
    expect(badLimit.status).toBe(400);
  });

  it("registers webhooks, records the write and emits signed order webhooks on demand", async () => {
    const received: Request[] = [];
    const { call, send } = mockApp({
      app: {
        shopifyWebhookSecret: "secret",
        deliver: (request) => {
          received.push(request);
          return Promise.resolve(new Response(null, { status: 200 }));
        },
      },
    });
    const created = await send(`${base}/webhooks.json`, {
      headers,
      json: { webhook: { topic: "checkouts/create", address: "http://n8n.test/webhook/checkout", format: "json" } },
    });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ webhook: { topic: "checkouts/create", api_version: "2026-10" } });

    const emitted = await send("/_admin/emit/shopify", {
      headers: {},
      json: { topic: "checkouts/create", order_id: "6000000001" },
    });

    expect(emitted.body).toEqual({
      delivered: [{ address: "http://n8n.test/webhook/checkout", kind: "delivered", status: 200 }],
    });
    const request = received[0];
    const payload = (await request?.text()) ?? "";
    expect(request?.headers.get("x-shopify-topic")).toBe("checkouts/create");
    expect(request?.headers.get("x-shopify-hmac-sha256")).toBe(signWebhook(payload, "secret"));
    expect(JSON.parse(payload)).toMatchObject({ token: "ck-0001", abandoned_checkout_url: expect.any(String) });
    expect((await call("/_admin/log?prefix=/shopify")).body).toMatchObject({
      writes: [{ method: "POST", path: `${base}/webhooks.json` }],
    });
  });

  it("rejects an invalid webhook topic with 422", async () => {
    const { send } = mockApp();
    const response = await send(`${base}/webhooks.json`, {
      headers,
      json: { webhook: { topic: "carts/teleport", address: "http://n8n.test/x" } },
    });
    expect(response.status).toBe(422);
  });
});

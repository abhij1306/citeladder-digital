import { describe, expect, it } from "vitest";
import { AUTH, mockApp } from "../testing.ts";
import { signWebhook } from "./shopify.ts";

const base = "/shopify/admin/api/2026-10";
const headers = AUTH.shopify;

describe("shopify admin REST mock", () => {
  it("lists open orders with Shopify field names and money as rupee strings", async () => {
    const { call } = mockApp();
    const { body } = await call(`${base}/orders.json`, { headers });
    expect(body).toMatchObject({
      orders: [
        {
          id: 6000000001,
          admin_graphql_api_id: "gid://shopify/Order/6000000001",
          name: "#1001",
          currency: "INR",
          financial_status: "paid",
          total_price: "12999.00",
          landing_site: expect.stringContaining("utm_campaign=bedcover_nov"),
          customer: { id: 7000010001, orders_count: 1, total_spent: "12999.00" },
          line_items: [{ product_id: 8000000001, variant_id: 8100000001, quantity: 1, price: "12999.00" }],
        },
        { id: 6000000002, discount_codes: [{ code: "GOOGLE10", amount: "299.80", type: "percentage" }] },
        {
          id: 6000000003,
          current_total_price: "12999.00",
          refunds: [{ refund_line_items: [{ line_item_id: 9100000004, quantity: 1, subtotal: "1499.00" }] }],
        },
      ],
    });
  });

  it("includes cancelled orders only for status any or cancelled", async () => {
    const { call } = mockApp();
    const any = await call(`${base}/orders/count.json?status=any`, { headers });
    const cancelled = await call(`${base}/orders.json?status=cancelled`, { headers });
    expect(any.body).toEqual({ count: 4 });
    expect(cancelled.body).toMatchObject({ orders: [{ id: 6000000004, cancelled_at: "2026-11-03T15:00:00Z" }] });
  });

  it("pages with a Link header whose page_info keeps the filters", async () => {
    const { call } = mockApp();
    const first = await call(`${base}/orders.json?status=any&limit=3`, { headers });
    const link = first.headers.get("link") ?? "";
    const next = new URL(/<([^>]+)>/.exec(link)?.[1] ?? "http://localhost");
    expect(link).toContain('rel="next"');
    const second = await call(`${next.pathname}${next.search}`, { headers });
    expect(second.body).toMatchObject({ orders: [{ id: 6000000004 }] });
    expect(second.headers.get("link")).toBeNull();
  });

  it("filters by created_at window and since_id", async () => {
    const { call } = mockApp();
    const window = await call(
      `${base}/orders.json?created_at_min=2026-11-03T00:00:00Z&created_at_max=2026-11-03T23:59:59Z`,
      { headers },
    );
    const since = await call(`${base}/orders.json?since_id=6000000002`, { headers });
    expect((window.body as { orders: { id: number }[] }).orders.map((order) => order.id)).toEqual([6000000003]);
    expect((since.body as { orders: { id: number }[] }).orders.map((order) => order.id)).toEqual([6000000003]);
  });

  it("serves products, customers and inventory levels", async () => {
    const { call } = mockApp();
    const products = await call(`${base}/products.json`, { headers });
    const customers = await call(`${base}/customers.json?limit=1`, { headers });
    const levels = await call(`${base}/inventory_levels.json?inventory_item_ids=8200000001`, { headers });
    expect(products.body).toMatchObject({
      products: [
        {
          id: 8000000001,
          handle: "melange-king-bed-cover-set",
          variants: [{ price: "12999.00", inventory_quantity: 3 }],
        },
        { id: 8000000002, variants: [{ price: "1499.00", compare_at_price: "1999.00" }] },
      ],
    });
    expect(customers.body).toMatchObject({
      customers: [
        { id: 7000010001, email_marketing_consent: { state: "subscribed" }, default_address: { city: "Pune" } },
      ],
    });
    expect(levels.body).toMatchObject({
      inventory_levels: [{ inventory_item_id: 8200000001, location_id: 7100000001, available: 3 }],
    });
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

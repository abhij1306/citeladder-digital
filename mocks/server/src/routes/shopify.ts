import { createHmac } from "node:crypto";
import { Hono, type Context } from "hono";
import { z } from "zod";
import type { MockDataset, ShopifyCustomer, ShopifyOrder } from "../dataset.ts";
import { readParams, rupees, sumBy, type Platform } from "../platform.ts";
import type { MockStore, ShopifyWebhook } from "../store.ts";

export const shopifyPlatform: Platform = {
  prefix: "/shopify",
  authorized: (c) => (c.req.header("x-shopify-access-token") ?? "").length > 0,
  error: (status, message) => ({ errors: status === 401 ? "[API] Invalid API key or access token" : message }),
};

export const WEBHOOK_TOPICS = ["orders/create", "orders/updated", "checkouts/create", "checkouts/update"] as const;

const PAGE_LIMIT = { fallback: 50, max: 250 } as const;

const listQuery = z.object({
  limit: z.coerce.number().int().min(1).max(PAGE_LIMIT.max).default(PAGE_LIMIT.fallback),
  offset: z.coerce.number().int().min(0).default(0),
  since_id: z.coerce.bigint().optional(),
  ids: z.string().optional(),
  status: z.enum(["open", "closed", "cancelled", "any"]).default("open"),
  created_at_min: z.iso.datetime({ offset: true }).optional(),
  created_at_max: z.iso.datetime({ offset: true }).optional(),
  updated_at_min: z.iso.datetime({ offset: true }).optional(),
  inventory_item_ids: z.string().optional(),
});

type ListQuery = z.infer<typeof listQuery>;

const webhookBody = z.object({
  webhook: z.object({
    topic: z.enum(WEBHOOK_TOPICS),
    address: z.url(),
    format: z.literal("json").default("json"),
  }),
});

function gid(kind: string, id: string): string {
  return `gid://shopify/${kind}/${id}`;
}

function orderUpdatedAt(order: ShopifyOrder): string {
  return [order.createdAt, order.cancelledAt, ...order.refunds.map((refund) => refund.createdAt)]
    .filter((value): value is string => value !== null)
    .reduce((latest, value) => (Date.parse(value) > Date.parse(latest) ? value : latest));
}

function customerJson(customer: ShopifyCustomer, orders: readonly ShopifyOrder[]) {
  const own = orders.filter((order) => order.customerId === customer.id && order.cancelledAt === null);
  return {
    id: Number(customer.id),
    admin_graphql_api_id: gid("Customer", customer.id),
    email: customer.email,
    phone: customer.phone,
    first_name: customer.firstName,
    last_name: customer.lastName,
    created_at: customer.createdAt,
    updated_at: customer.consentUpdatedAt ?? customer.createdAt,
    orders_count: own.length,
    total_spent: rupees(sumBy(own, orderTotalPaise)),
    currency: "INR",
    email_marketing_consent: {
      state: customer.emailConsent,
      opt_in_level: "single_opt_in",
      consent_updated_at: customer.consentUpdatedAt,
    },
    sms_marketing_consent: {
      state: customer.smsConsent,
      opt_in_level: "single_opt_in",
      consent_updated_at: customer.consentUpdatedAt,
      consent_collected_from: "SHOPIFY",
    },
    default_address: customer.city === null ? null : { city: customer.city, country_code: "IN" },
  };
}

function lineTotalPaise(order: ShopifyOrder): number {
  return sumBy(order.lines, (line) => line.pricePaise * line.quantity);
}

function orderTotalPaise(order: ShopifyOrder): number {
  return lineTotalPaise(order) - sumBy(order.discountCodes, (code) => code.amountPaise);
}

function orderJson(order: ShopifyOrder, data: MockDataset) {
  const customer = data.shopify.customers.find((entry) => entry.id === order.customerId);
  const discounts = sumBy(order.discountCodes, (code) => code.amountPaise);
  const refunded = sumBy(order.refunds, (refund) => sumBy(refund.lines, (line) => line.subtotalPaise));
  return {
    id: Number(order.id),
    admin_graphql_api_id: gid("Order", order.id),
    name: `#${order.number}`,
    order_number: order.number,
    email: customer?.email ?? null,
    created_at: order.createdAt,
    updated_at: orderUpdatedAt(order),
    processed_at: order.createdAt,
    cancelled_at: order.cancelledAt,
    cancel_reason: order.cancelledAt === null ? null : "customer",
    currency: "INR",
    presentment_currency: "INR",
    financial_status: order.financialStatus,
    fulfillment_status: null,
    source_name: order.sourceName,
    landing_site: order.landingSite,
    referring_site: order.referringSite,
    checkout_token: order.checkoutToken,
    discount_codes: order.discountCodes.map((code) => ({
      code: code.code,
      amount: rupees(code.amountPaise),
      type: code.type,
    })),
    total_line_items_price: rupees(lineTotalPaise(order)),
    total_discounts: rupees(discounts),
    subtotal_price: rupees(orderTotalPaise(order)),
    total_tax: "0.00",
    total_price: rupees(orderTotalPaise(order)),
    current_total_price: rupees(Math.max(0, orderTotalPaise(order) - refunded)),
    customer: customer === undefined ? null : customerJson(customer, data.shopify.orders),
    line_items: order.lines.map((line) => ({
      id: Number(line.id),
      admin_graphql_api_id: gid("LineItem", line.id),
      product_id: Number(line.productId),
      variant_id: Number(line.variantId),
      title: line.title,
      name: line.title,
      sku: line.sku,
      quantity: line.quantity,
      price: rupees(line.pricePaise),
      total_discount: "0.00",
    })),
    refunds: order.refunds.map((refund) => ({
      id: Number(refund.id),
      admin_graphql_api_id: gid("Refund", refund.id),
      order_id: Number(order.id),
      created_at: refund.createdAt,
      refund_line_items: refund.lines.map((line, index) => ({
        id: Number(refund.id) * 100 + index,
        line_item_id: Number(line.lineItemId),
        quantity: line.quantity,
        subtotal: rupees(line.subtotalPaise),
        restock_type: "return",
      })),
    })),
  };
}

function productJson(product: MockDataset["shopify"]["products"][number]) {
  return {
    id: Number(product.id),
    admin_graphql_api_id: gid("Product", product.id),
    title: product.title,
    handle: product.handle,
    product_type: product.productType,
    status: product.status,
    created_at: product.createdAt,
    updated_at: product.createdAt,
    image: { src: product.imageUrl },
    images: [{ src: product.imageUrl, position: 1 }],
    variants: product.variants.map((variant) => ({
      id: Number(variant.id),
      admin_graphql_api_id: gid("ProductVariant", variant.id),
      product_id: Number(product.id),
      title: variant.title,
      sku: variant.sku,
      price: rupees(variant.pricePaise),
      compare_at_price: variant.compareAtPricePaise === null ? null : rupees(variant.compareAtPricePaise),
      inventory_item_id: Number(variant.inventoryItemId),
      inventory_quantity: variant.available,
    })),
  };
}

function inWindow(at: string, query: ListQuery): boolean {
  const time = Date.parse(at);
  return (
    (query.created_at_min === undefined || time >= Date.parse(query.created_at_min)) &&
    (query.created_at_max === undefined || time <= Date.parse(query.created_at_max))
  );
}

function matchesStatus(order: ShopifyOrder, status: ListQuery["status"]): boolean {
  switch (status) {
    case "any":
      return true;
    case "cancelled":
      return order.cancelledAt !== null;
    case "open":
    case "closed":
      return order.cancelledAt === null;
    default: {
      const unreachable: never = status;
      return unreachable;
    }
  }
}

function byIdFilters<T extends { readonly id: string }>(rows: readonly T[], query: ListQuery): readonly T[] {
  const ids = query.ids === undefined ? undefined : new Set(query.ids.split(","));
  const sinceId = query.since_id;
  return rows
    .filter((row) => ids === undefined || ids.has(row.id))
    .filter((row) => sinceId === undefined || BigInt(row.id) > sinceId)
    .toSorted((a, b) => (BigInt(a.id) < BigInt(b.id) ? -1 : 1));
}

function listParams(c: Context): Record<string, string> {
  const { page_info: pageInfo, ...raw } = c.req.query();
  if (pageInfo === undefined) return raw;
  const restored = Object.fromEntries(new URLSearchParams(Buffer.from(pageInfo, "base64url").toString("utf8")));
  return raw.limit === undefined ? restored : { ...restored, limit: raw.limit };
}

function page<T>(c: Context, rows: readonly T[], query: ListQuery): readonly T[] {
  const end = query.offset + query.limit;
  if (end < rows.length) {
    const filters = new URLSearchParams(listParams(c));
    filters.delete("limit");
    filters.set("offset", String(end));
    const pageInfo = Buffer.from(filters.toString()).toString("base64url");
    const next = new URL(c.req.url);
    next.search = new URLSearchParams({ limit: String(query.limit), page_info: pageInfo }).toString();
    c.header("Link", `<${next.toString()}>; rel="next"`);
  }
  return rows.slice(query.offset, end);
}

function parseList(c: Context): ListQuery | undefined {
  const parsed = listQuery.safeParse(listParams(c));
  return parsed.success ? parsed.data : undefined;
}

export function shopifyRoutes(store: MockStore) {
  const app = new Hono();
  const invalid = (c: Context) => c.json({ errors: "Bad Request" }, 400);

  app.get("/admin/api/:version/orders.json", (c) => {
    const query = parseList(c);
    if (query === undefined) return invalid(c);
    const data = store.state().data;
    const rows = byIdFilters(data.shopify.orders, query)
      .filter((order) => matchesStatus(order, query.status) && inWindow(order.createdAt, query))
      .filter((order) => query.updated_at_min === undefined || orderUpdatedAt(order) >= query.updated_at_min);
    return c.json({ orders: page(c, rows, query).map((order) => orderJson(order, data)) });
  });

  app.get("/admin/api/:version/orders/count.json", (c) => {
    const query = parseList(c);
    if (query === undefined) return invalid(c);
    const orders = store.state().data.shopify.orders;
    return c.json({
      count: orders.filter((order) => matchesStatus(order, query.status) && inWindow(order.createdAt, query)).length,
    });
  });

  app.get("/admin/api/:version/products.json", (c) => {
    const query = parseList(c);
    if (query === undefined) return invalid(c);
    const rows = byIdFilters(store.state().data.shopify.products, query);
    return c.json({ products: page(c, rows, query).map(productJson) });
  });

  app.get("/admin/api/:version/customers.json", (c) => {
    const query = parseList(c);
    if (query === undefined) return invalid(c);
    const data = store.state().data;
    const rows = byIdFilters(data.shopify.customers, query).filter((customer) => inWindow(customer.createdAt, query));
    return c.json({ customers: page(c, rows, query).map((customer) => customerJson(customer, data.shopify.orders)) });
  });

  app.get("/admin/api/:version/inventory_levels.json", (c) => {
    const query = parseList(c);
    if (query?.inventory_item_ids === undefined)
      return c.json({ errors: { inventory_item_ids: ["is required"] } }, 422);
    const wanted = new Set(query.inventory_item_ids.split(","));
    const data = store.state().data;
    const levels = data.shopify.products
      .flatMap((product) => product.variants.map((variant) => ({ variant, updatedAt: product.createdAt })))
      .filter(({ variant }) => wanted.has(variant.inventoryItemId))
      .map(({ variant, updatedAt }) => ({
        inventory_item_id: Number(variant.inventoryItemId),
        location_id: Number(data.shopify.locationId),
        available: variant.available,
        updated_at: updatedAt,
        admin_graphql_api_id: gid(
          "InventoryLevel",
          `${data.shopify.locationId}?inventory_item_id=${variant.inventoryItemId}`,
        ),
      }));
    return c.json({ inventory_levels: levels });
  });

  app.get("/admin/api/:version/webhooks.json", (c) =>
    c.json({
      webhooks: store.state().webhooks.map((hook) => webhookJson(hook, c.req.param("version"))),
    }),
  );

  app.post("/admin/api/:version/webhooks.json", async (c) => {
    const parsed = webhookBody.safeParse(await readParams(c));
    if (!parsed.success) return c.json({ errors: { topic: ["Invalid topic specified."] } }, 422);
    const hook = {
      id: store.nextId(),
      topic: parsed.data.webhook.topic,
      address: parsed.data.webhook.address,
      createdAt: store.now().toISOString(),
    };
    store.update((state) => ({ ...state, webhooks: [...state.webhooks, hook] }));
    store.record({ method: "POST", path: c.req.path, body: parsed.data });
    return c.json({ webhook: webhookJson(hook, c.req.param("version")) }, 201);
  });

  app.delete("/admin/api/:version/webhooks/:file", (c) => {
    const id = c.req.param("file").replace(/\.json$/, "");
    if (!store.state().webhooks.some((hook) => hook.id === id)) return c.json({ errors: "Not Found" }, 404);
    store.update((state) => ({ ...state, webhooks: state.webhooks.filter((hook) => hook.id !== id) }));
    store.record({ method: "DELETE", path: c.req.path, body: null });
    return c.json({});
  });

  return app;
}

function webhookJson(hook: ShopifyWebhook, version: string) {
  return {
    id: Number(hook.id),
    address: hook.address,
    topic: hook.topic,
    created_at: hook.createdAt,
    updated_at: hook.createdAt,
    format: "json",
    fields: [],
    metafield_namespaces: [],
    api_version: version,
  };
}

export function webhookPayload(topic: (typeof WEBHOOK_TOPICS)[number], order: ShopifyOrder, data: MockDataset) {
  const json = orderJson(order, data);
  if (topic.startsWith("orders/")) return json;
  return {
    id: json.id,
    token: order.checkoutToken ?? `checkout-${order.id}`,
    cart_token: null,
    email: json.email,
    created_at: json.created_at,
    updated_at: json.updated_at,
    completed_at: null,
    currency: "INR",
    landing_site: json.landing_site,
    referring_site: json.referring_site,
    abandoned_checkout_url: `https://${data.accounts.shopifyShop}/checkouts/${order.checkoutToken ?? order.id}/recover`,
    discount_codes: json.discount_codes,
    line_items: json.line_items.map((line) => ({ ...line, line_price: line.price })),
    subtotal_price: json.subtotal_price,
    total_price: json.total_price,
    customer: json.customer,
  };
}

export function signWebhook(body: string, secret: string): string {
  return createHmac("sha256", secret).update(body, "utf8").digest("base64");
}

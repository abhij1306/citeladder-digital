import { Hono } from "hono";
import { z } from "zod";
import type { MockDataset, ShopifyCustomer, ShopifyOrder } from "../dataset.ts";
import { decodeCursor, encodeCursor, readParams, rupees, sumBy } from "../platform.ts";
import type { MockStore } from "../store.ts";
import { customerJson, orderTotalPaise, orderUpdatedAt } from "./shopify.ts";

type Product = MockDataset["shopify"]["products"][number];
type Variables = z.infer<typeof variablesSchema>;

const variablesSchema = z.object({
  first: z.number().int().positive().default(10),
  after: z.string().nullable().default(null),
  query: z.string().nullable().default(null),
  id: z.string().default(""),
});
const requestSchema = z.object({
  query: z.string().min(1),
  variables: variablesSchema.default(variablesSchema.parse({})),
});
const tokenRequest = z.object({
  grant_type: z.literal("client_credentials"),
  client_id: z.string().min(1),
  client_secret: z.string().min(1),
});

const SCOPES = ["read_orders", "read_all_orders", "read_products", "read_customers", "read_inventory"];
const COST_PER_NODE = 20;
const MAX_COST = 1_000;
const LINES_SHOWN = 10;
const REFUNDS_SHOWN = 10;
const ALL_REFUNDS = 250;
const REFUND_LINES_SHOWN = 5;
const VARIANTS_SHOWN = 20;

const money = (paise: number) => ({ shopMoney: { amount: rupees(paise) } });
const gid = (node: { readonly type: string; readonly id: string }) => `gid://shopify/${node.type}/${node.id}`;

function slice<T>(nodes: readonly T[], input: { readonly first: number; readonly after: string | null }) {
  const from = decodeCursor(input.after ?? undefined);
  const end = from + input.first;
  return {
    nodes: nodes.slice(from, end),
    pageInfo: { hasNextPage: end < nodes.length, endCursor: nodes.length === 0 ? null : encodeCursor(end) },
  };
}

function changed<T extends { readonly updatedAt: string }>(rows: readonly T[], variables: Variables) {
  const since = /updated_at:>='([^']+)'/.exec(variables.query ?? "")?.[1];
  const kept = rows
    .filter((row) => since === undefined || Date.parse(row.updatedAt) >= Date.parse(since))
    .toSorted((left, right) => Date.parse(left.updatedAt) - Date.parse(right.updatedAt));
  return slice(kept, variables);
}

function lineNodes(order: ShopifyOrder) {
  return order.lines.map((line) => ({
    id: gid({ type: "LineItem", id: line.id }),
    quantity: line.quantity,
    product: { legacyResourceId: line.productId },
    variant: { legacyResourceId: line.variantId },
    originalUnitPriceSet: money(line.pricePaise),
  }));
}

function refundLineNodes(refund: ShopifyOrder["refunds"][number]) {
  return refund.lines.map((line) => ({
    quantity: line.quantity,
    lineItem: { id: gid({ type: "LineItem", id: line.lineItemId }) },
  }));
}

function refundNodes(order: ShopifyOrder, page: { readonly first: number; readonly lines: number }) {
  return order.refunds.slice(0, page.first).map((refund) => ({
    id: gid({ type: "Refund", id: refund.id }),
    refundLineItems: slice(refundLineNodes(refund), { first: page.lines, after: null }),
  }));
}

function variantNodes(product: Product) {
  return product.variants.map((variant) => ({
    legacyResourceId: variant.id,
    sku: variant.sku,
    price: rupees(variant.pricePaise),
    inventoryQuantity: variant.available,
    inventoryItem: { legacyResourceId: variant.inventoryItemId, unitCost: null },
  }));
}

function customerNode(customer: ShopifyCustomer, orders: readonly ShopifyOrder[]) {
  const json = customerJson(customer, orders);
  const consentAt = customer.consentUpdatedAt;
  return {
    legacyResourceId: customer.id,
    updatedAt: json.updated_at,
    numberOfOrders: String(json.orders_count),
    amountSpent: { amount: json.total_spent },
    defaultEmailAddress:
      customer.email === null
        ? null
        : {
            emailAddress: customer.email,
            marketingState: customer.emailConsent.toUpperCase(),
            marketingUpdatedAt: consentAt,
          },
    defaultPhoneNumber:
      customer.phone === null
        ? null
        : {
            phoneNumber: customer.phone,
            smsMarketingConsent: { state: customer.smsConsent.toUpperCase(), updatedAt: consentAt },
          },
    defaultAddress: customer.city === null ? null : { city: customer.city },
  };
}

function orderNode(order: ShopifyOrder, customers: ReadonlyMap<string, ShopifyCustomer>) {
  const customer = customers.get(order.customerId ?? "");
  const visit = { landingPage: order.landingSite, referrerUrl: order.referringSite };
  return {
    id: gid({ type: "Order", id: order.id }),
    legacyResourceId: order.id,
    test: false,
    createdAt: order.createdAt,
    updatedAt: orderUpdatedAt(order),
    cancelledAt: order.cancelledAt,
    displayFinancialStatus: order.financialStatus.toUpperCase(),
    currencyCode: "INR",
    totalPriceSet: money(orderTotalPaise(order)),
    totalDiscountsSet: money(sumBy(order.discountCodes, (code) => code.amountPaise)),
    discountCodes: order.discountCodes.map((code) => code.code),
    email: customer?.email ?? null,
    customer:
      customer === undefined
        ? null
        : {
            defaultEmailAddress: customer.email === null ? null : { emailAddress: customer.email },
            defaultPhoneNumber: customer.phone === null ? null : { phoneNumber: customer.phone },
          },
    customerJourneySummary: { firstVisit: visit, lastVisit: visit },
    lineItems: slice(lineNodes(order), { first: LINES_SHOWN, after: null }),
    refunds: refundNodes(order, { first: REFUNDS_SHOWN, lines: REFUND_LINES_SHOWN }),
  };
}

function innerItems(data: MockDataset, variables: Variables) {
  const [, type, id] = /^gid:\/\/shopify\/(\w+)\/(\d+)$/.exec(variables.id) ?? [];
  const page = { first: variables.first, after: variables.after };
  const order = data.shopify.orders.find((entry) => type === "Order" && entry.id === id);
  if (order !== undefined) return slice(lineNodes(order), page);
  const product = data.shopify.products.find((entry) => type === "Product" && entry.id === id);
  if (product !== undefined) return slice(variantNodes(product), page);
  const refund = data.shopify.orders
    .flatMap((entry) => entry.refunds)
    .find((entry) => type === "Refund" && entry.id === id);
  return refund === undefined ? null : slice(refundLineNodes(refund), page);
}

function answer(data: MockDataset, operation: string, variables: Variables): Record<string, unknown> | null {
  const shop = data.shopify;
  switch (operation) {
    case "Shop":
      return {
        shop: { name: "Demo Home Textiles", currencyCode: data.currency, ianaTimezone: data.timeZone },
        currentAppInstallation: { accessScopes: SCOPES.map((handle) => ({ handle })) },
      };
    case "Probe":
    case "Customers": {
      const page = changed(
        shop.customers.map((customer) => ({ ...customer, updatedAt: customer.consentUpdatedAt ?? customer.createdAt })),
        variables,
      );
      const shown = new Set(page.nodes.map((customer) => customer.id));
      const orders = new Map<string, ShopifyOrder[]>();
      for (const order of shop.orders) {
        const owner = order.customerId ?? "";
        if (shown.has(owner)) orders.set(owner, [...(orders.get(owner) ?? []), order]);
      }
      return {
        customers: {
          ...page,
          nodes: page.nodes.map((customer) => customerNode(customer, orders.get(customer.id) ?? [])),
        },
      };
    }
    case "Orders": {
      const customers = new Map(shop.customers.map((customer) => [customer.id, customer]));
      const page = changed(
        shop.orders.map((order) => ({ order, updatedAt: orderUpdatedAt(order) })),
        variables,
      );
      return { orders: { ...page, nodes: page.nodes.map(({ order }) => orderNode(order, customers)) } };
    }
    case "Products": {
      const page = changed(
        shop.products.map((product) => ({ ...product, updatedAt: product.createdAt })),
        variables,
      );
      return {
        products: {
          ...page,
          nodes: page.nodes.map((product) => ({
            id: gid({ type: "Product", id: product.id }),
            legacyResourceId: product.id,
            title: product.title,
            handle: product.handle,
            status: product.status.toUpperCase(),
            updatedAt: product.updatedAt,
            featuredMedia: { preview: { image: { url: product.imageUrl } } },
            variants: slice(variantNodes(product), { first: VARIANTS_SHOWN, after: null }),
          })),
        },
      };
    }
    case "AllRefunds": {
      const order = shop.orders.find((entry) => gid({ type: "Order", id: entry.id }) === variables.id);
      return { node: order === undefined ? null : { refunds: refundNodes(order, { first: ALL_REFUNDS, lines: 1 }) } };
    }
    case "More":
      return { node: { items: innerItems(data, variables) } };
    default:
      return null;
  }
}

export function shopifyGraphqlRoutes(store: MockStore) {
  const app = new Hono();

  app.post("/admin/oauth/access_token", async (c) => {
    const parsed = tokenRequest.safeParse(await readParams(c));
    if (!parsed.success || parsed.data.client_id === "unknown") {
      return c.json({ error: "application_cannot_be_found", error_description: "Unknown app" }, 400);
    }
    return c.json({ access_token: "shpat_mock_access", scope: SCOPES.join(","), expires_in: 86_399 });
  });

  app.post("/admin/api/:version/graphql.json", async (c) => {
    const parsed = requestSchema.safeParse(await readParams(c));
    if (!parsed.success) return c.json({ errors: [{ message: "Invalid request" }] }, 400);
    const { query, variables } = parsed.data;
    const requestedQueryCost = variables.first * COST_PER_NODE;
    const cost = { requestedQueryCost, maxCost: MAX_COST };
    const operation = /^\s*query (\w+)/.exec(query)?.[1] ?? "";
    if (operation === "Orders" && requestedQueryCost > MAX_COST) {
      return c.json({
        errors: [{ message: "Query cost is too high", extensions: { code: "MAX_COST_EXCEEDED", ...cost } }],
      });
    }
    const data = answer(store.state().data, operation, variables);
    if (data === null) return c.json({ errors: [{ message: `Unknown operation ${operation}` }] });
    return c.json({
      data,
      extensions: {
        cost: {
          requestedQueryCost,
          throttleStatus: { maximumAvailable: 20_000, currentlyAvailable: 20_000, restoreRate: 1_000 },
        },
      },
    });
  });

  return app;
}

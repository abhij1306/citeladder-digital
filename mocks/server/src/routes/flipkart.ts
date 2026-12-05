import { Hono, type Context } from "hono";
import { z } from "zod";
import { generateMarketplaceDemo, type DemoMarketplaceData } from "../marketplaces.ts";
import { hasBearer, rupees, type Platform } from "../platform.ts";

const TOKEN_PATH = "/oauth-service/oauth/token";
const SHIPMENTS_PATH = "/sellers/v3/shipments/filter/";
const MAX_PAGE_SIZE = 20;
const MAX_SKUS = 10;
const CANCEL_EVERY = 25;

export const flipkartPlatform: Platform = {
  prefix: "/flipkart",
  authorized: (c) =>
    c.req.path.endsWith(TOKEN_PATH) ? /^Basic \S+$/.test(c.req.header("authorization") ?? "") : hasBearer(c),
  error: (status, message) => ({ errors: [{ code: status, message }] }),
};

type FlipkartItem = {
  readonly orderItemId: string;
  readonly orderId: string;
  readonly orderDate: string;
  readonly status: "SHIPPED" | "DELIVERED" | "CANCELLED";
  readonly sku: string;
  readonly fsn: string;
  readonly quantity: number;
  readonly sellingPricePaise: number;
};

const filterSchema = z.object({
  type: z.enum(["preDispatch", "postDispatch", "cancelled"]),
  states: z.array(z.string()).default([]),
  orderDate: z.object({ from: z.iso.datetime({ offset: true }), to: z.iso.datetime({ offset: true }) }).optional(),
});

const filterBodySchema = z.object({
  filter: filterSchema,
  pagination: z.object({ pageSize: z.number().int().min(1).max(MAX_PAGE_SIZE) }).default({ pageSize: MAX_PAGE_SIZE }),
});

const cursorSchema = z.object({
  filter: filterSchema,
  pageSize: z.number().int().min(1).max(MAX_PAGE_SIZE),
  offset: z.number().int().min(0),
});
type Cursor = z.infer<typeof cursorSchema>;

let demo: DemoMarketplaceData | undefined;

function flipkartData() {
  demo ??= generateMarketplaceDemo();
  const listings = demo.listings.filter((listing) => listing.channel === "flipkart");
  const fsnOf = new Map(listings.map((listing) => [listing.productId, listing.channelProductId]));
  const items = demo.orders
    .filter((order) => order.channel === "flipkart")
    .map((order, index): FlipkartItem => ({
      orderItemId: `${order.orderId.slice(2)}01`,
      orderId: order.orderId,
      orderDate: new Date(order.createdAt).toISOString(),
      status: statusAt(index),
      sku: order.productId,
      fsn: fsnOf.get(order.productId) ?? `FSN${order.productId}`,
      quantity: order.qty,
      sellingPricePaise: order.pricePaise * order.qty,
    }));
  return { items, listings };
}

function statusAt(index: number): FlipkartItem["status"] {
  if (index % CANCEL_EVERY === CANCEL_EVERY - 1) return "CANCELLED";
  return index % 2 === 0 ? "DELIVERED" : "SHIPPED";
}

function matches(item: FlipkartItem, filter: Cursor["filter"]): boolean {
  const cancelled = item.status === "CANCELLED";
  if ((filter.type === "cancelled") !== cancelled || filter.type === "preDispatch") return false;
  if (filter.states.length > 0 && !filter.states.includes(item.status)) return false;
  if (filter.orderDate === undefined) return true;
  const at = Date.parse(item.orderDate);
  return at >= Date.parse(filter.orderDate.from) && at <= Date.parse(filter.orderDate.to);
}

function shipmentPage(c: Context, cursor: Cursor) {
  const selected = flipkartData().items.filter((item) => matches(item, cursor.filter));
  const page = selected.slice(cursor.offset, cursor.offset + cursor.pageSize);
  const hasMore = cursor.offset + cursor.pageSize < selected.length;
  const next = Buffer.from(JSON.stringify({ ...cursor, offset: cursor.offset + cursor.pageSize })).toString(
    "base64url",
  );
  return c.json({
    hasMore,
    nextPageUrl: hasMore ? `${SHIPMENTS_PATH.replace("/sellers", "")}?pageToken=${next}` : null,
    shipments: page.map((item) => ({
      shipmentId: `SH${item.orderItemId}`,
      dispatchByDate: item.orderDate,
      orderItems: [
        {
          orderItemId: item.orderItemId,
          orderId: item.orderId,
          orderDate: item.orderDate,
          status: item.status,
          sku: item.sku,
          fsn: item.fsn,
          quantity: item.quantity,
          paymentType: "PREPAID",
          priceComponents: {
            sellingPrice: Number(rupees(item.sellingPricePaise)),
            totalPrice: Number(rupees(item.sellingPricePaise)),
            shippingCharge: 0,
            customerPrice: Number(rupees(item.sellingPricePaise)),
            flipkartDiscount: 0,
          },
        },
      ],
    })),
  });
}

function decodeCursor(token: string | undefined): Cursor | null {
  if (token === undefined) return null;
  try {
    return cursorSchema.parse(JSON.parse(Buffer.from(token, "base64url").toString("utf8")));
  } catch {
    return null;
  }
}

export function flipkartRoutes() {
  const app = new Hono();

  app.get(TOKEN_PATH, (c) => {
    if (c.req.query("grant_type") !== "client_credentials") {
      return c.json(flipkartPlatform.error(400, "grant_type must be client_credentials"), 400);
    }
    return c.json({ access_token: "mock-flipkart-token", token_type: "bearer", expires_in: 3600, scope: "Seller_Api" });
  });

  app.post(SHIPMENTS_PATH, async (c) => {
    const body = filterBodySchema.safeParse(await c.req.json<unknown>().catch(() => null));
    if (!body.success) return c.json(flipkartPlatform.error(400, "Invalid shipment filter"), 400);
    return shipmentPage(c, { filter: body.data.filter, pageSize: body.data.pagination.pageSize, offset: 0 });
  });

  app.get(SHIPMENTS_PATH, (c) => {
    const cursor = decodeCursor(c.req.query("pageToken"));
    if (cursor === null) return c.json(flipkartPlatform.error(400, "Invalid page token"), 400);
    return shipmentPage(c, cursor);
  });

  app.get("/sellers/listings/v3/:skus", (c) => {
    const skus = c.req.param("skus").split(",");
    if (skus.length > MAX_SKUS) return c.json(flipkartPlatform.error(400, "At most 10 SKU ids per call"), 400);
    const bySku = new Map(flipkartData().listings.map((listing) => [listing.productId, listing]));
    const known = skus.flatMap((sku) => {
      const listing = bySku.get(sku);
      return listing === undefined ? [] : [[sku, listing] as const];
    });
    return c.json({
      available: Object.fromEntries(
        known.map(([sku, listing]) => [
          sku,
          {
            product_id: listing.channelProductId,
            listing_status: "ACTIVE",
            price: {
              mrp: Number(rupees(listing.mrpPaise)),
              selling_price: Number(rupees(listing.pricePaise)),
              currency: "INR",
            },
            locations: [{ id: "LOC-MAIN", status: "ENABLED", inventory: listing.stock }],
          },
        ]),
      ),
      unavailable: skus.filter((sku) => !bySku.has(sku)),
      invalid: [],
    });
  });

  return app;
}

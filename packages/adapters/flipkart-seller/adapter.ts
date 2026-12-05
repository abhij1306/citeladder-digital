import { LIMITS, localDate } from "@citeladder/core";
import { z } from "zod";
import {
  blankToNull,
  engineHttp,
  health,
  parseBaseUrl,
  requestJson,
  type EngineHttp,
  type HealthResult,
  type HttpSettings,
} from "../kit/index.ts";

export const FLIPKART_DEFAULT_BASE = "https://api.flipkart.net";

export type FlipkartConfig = { readonly http: EngineHttp };

export type FlipkartCredentials = {
  readonly baseUrl: string;
  readonly appId: string;
  readonly appSecret: string;
};

export type FlipkartOrderStatus = "dispatched" | "delivered" | "cancelled";

export type FlipkartOrderLine = {
  readonly orderId: string;
  readonly orderItemId: string;
  readonly orderedAt: Date;
  readonly status: FlipkartOrderStatus;
  readonly sku: string;
  readonly fsn: string;
  readonly quantity: number;
  readonly sellingPricePaise: number;
};

export type FlipkartListing = {
  readonly sku: string;
  readonly fsn: string;
  readonly pricePaise: number;
  readonly mrpPaise: number;
  readonly stock: number;
  readonly status: "active" | "inactive" | "out_of_stock";
};

const PAISE_PER_RUPEE = 100;
const SHIPMENTS_PATH = "/sellers/v3/shipments/filter/";

const rupeesToPaise = z
  .number()
  .nonnegative()
  .transform((value) => Math.round(value * PAISE_PER_RUPEE));

const tokenSchema = z.object({ access_token: z.string().min(1), token_type: z.string(), expires_in: z.number() });

const orderItemSchema = z.object({
  orderItemId: z.string().min(1),
  orderId: z.string().min(1),
  orderDate: z.iso.datetime({ offset: true }),
  status: z.string(),
  sku: z.string().min(1),
  fsn: z.string().min(1),
  quantity: z.number().int().positive(),
  priceComponents: z.object({ sellingPrice: rupeesToPaise }),
});

const shipmentsSchema = z.object({
  hasMore: z.boolean(),
  nextPageUrl: z.string().startsWith("/").nullable().optional(),
  shipments: z.array(z.object({ shipmentId: z.string(), orderItems: z.array(orderItemSchema) })),
});

const listingSchema = z.object({
  product_id: z.string().min(1),
  listing_status: z.enum(["ACTIVE", "INACTIVE"]),
  price: z.object({ mrp: rupeesToPaise, selling_price: rupeesToPaise, currency: z.literal("INR") }),
  locations: z.array(z.object({ id: z.string(), status: z.string(), inventory: z.number().int().nonnegative() })),
});

const listingsSchema = z.object({
  available: z.record(z.string(), listingSchema).optional(),
  unavailable: z.array(z.string()).optional(),
  invalid: z.array(z.string()).optional(),
});

const STATUS_OF: ReadonlyMap<string, FlipkartOrderStatus> = new Map([
  ["SHIPPED", "dispatched"],
  ["DELIVERED", "delivered"],
  ["CANCELLED", "cancelled"],
]);

function slugSuffix(clientSlug: string): string {
  return clientSlug.toUpperCase().replaceAll("-", "_");
}

function sellerPath(next: string): string {
  return next.startsWith("/sellers/") ? next : `/sellers${next}`;
}

export function flipkartCredentialsFromEnv(env: NodeJS.ProcessEnv, clientSlug: string): FlipkartCredentials | null {
  const suffix = slugSuffix(clientSlug);
  const appId = blankToNull(env[`FLIPKART_APP_ID_${suffix}`]);
  const appSecret = blankToNull(env[`FLIPKART_CLIENT_SECRET_${suffix}`]);
  if (appId === null || appSecret === null) return null;
  const baseUrl = blankToNull(env["FLIPKART_API_BASE"]) ?? FLIPKART_DEFAULT_BASE;
  return { baseUrl: parseBaseUrl("FLIPKART_API_BASE", baseUrl), appId, appSecret };
}

export async function flipkartHttp(credentials: FlipkartCredentials, settings: HttpSettings): Promise<EngineHttp> {
  const basic = Buffer.from(`${credentials.appId}:${credentials.appSecret}`).toString("base64");
  const tokenHttp = engineHttp(
    { engine: "flipkart_seller", baseUrl: credentials.baseUrl, headers: { authorization: `Basic ${basic}` } },
    settings,
  );
  const token = await requestJson(tokenHttp, {
    method: "GET",
    path: "/oauth-service/oauth/token",
    query: [
      ["grant_type", "client_credentials"],
      ["scope", "Seller_Api"],
    ],
    schema: tokenSchema,
  });
  return engineHttp(
    {
      engine: "flipkart_seller",
      baseUrl: credentials.baseUrl,
      headers: { authorization: `Bearer ${token.access_token}` },
    },
    settings,
  );
}

function orderLine(item: z.output<typeof orderItemSchema>): FlipkartOrderLine | null {
  const status = STATUS_OF.get(item.status);
  if (status === undefined) return null;
  return {
    orderId: item.orderId,
    orderItemId: item.orderItemId,
    orderedAt: new Date(item.orderDate),
    status,
    sku: item.sku,
    fsn: item.fsn,
    quantity: item.quantity,
    sellingPricePaise: item.priceComponents.sellingPrice,
  };
}

type ShipmentFilter = {
  readonly type: "postDispatch" | "cancelled";
  readonly states: readonly string[];
};

const FILTERS: readonly ShipmentFilter[] = [
  { type: "postDispatch", states: ["SHIPPED", "DELIVERED"] },
  { type: "cancelled", states: ["CANCELLED"] },
];

type ShipmentPage = z.output<typeof shipmentsSchema>;

async function* linesFrom(
  cfg: FlipkartConfig,
  input: { readonly page: ShipmentPage; readonly pages: number; readonly filter: ShipmentFilter },
): AsyncGenerator<FlipkartOrderLine> {
  for (const shipment of input.page.shipments) {
    for (const item of shipment.orderItems) {
      const line = orderLine(item);
      if (line !== null) yield line;
    }
  }
  const next = input.page.nextPageUrl ?? null;
  if (!input.page.hasMore || next === null) return;
  if (input.pages >= LIMITS.flipkartShipmentPages) {
    throw new Error(`Flipkart has more than ${input.pages} pages of ${input.filter.type} shipments; narrow the window`);
  }
  const page = await requestJson(cfg.http, { method: "GET", path: sellerPath(next), schema: shipmentsSchema });
  yield* linesFrom(cfg, { page, pages: input.pages + 1, filter: input.filter });
}

async function* filteredShipments(
  cfg: FlipkartConfig,
  input: { readonly filter: ShipmentFilter; readonly from: Date; readonly to: Date },
): AsyncGenerator<FlipkartOrderLine> {
  const page = await requestJson(cfg.http, {
    method: "POST",
    path: SHIPMENTS_PATH,
    body: {
      filter: {
        type: input.filter.type,
        states: input.filter.states,
        orderDate: { from: input.from.toISOString(), to: input.to.toISOString() },
      },
      pagination: { pageSize: LIMITS.flipkartPageSize },
      sort: { field: "orderDate", order: "asc" },
    },
    schema: shipmentsSchema,
  });
  yield* linesFrom(cfg, { page, pages: 1, filter: input.filter });
}

export async function* flipkartOrderLines(
  cfg: FlipkartConfig,
  window: { readonly from: Date; readonly to: Date },
): AsyncGenerator<FlipkartOrderLine> {
  for (const filter of FILTERS) yield* filteredShipments(cfg, { filter, ...window });
}

function listingOf(sku: string, listing: z.output<typeof listingSchema>): FlipkartListing {
  const stock = listing.locations.reduce((total, location) => total + location.inventory, 0);
  const status = listing.listing_status === "INACTIVE" ? "inactive" : "active";
  return {
    sku,
    fsn: listing.product_id,
    pricePaise: listing.price.selling_price,
    mrpPaise: listing.price.mrp,
    stock,
    status: status === "active" && stock === 0 ? "out_of_stock" : status,
  };
}

export async function flipkartListings(cfg: FlipkartConfig, skus: readonly string[]): Promise<FlipkartListing[]> {
  const unique = [...new Set(skus)];
  const batches = Array.from({ length: Math.ceil(unique.length / LIMITS.flipkartSkusPerRequest) }, (_, at) =>
    unique.slice(at * LIMITS.flipkartSkusPerRequest, (at + 1) * LIMITS.flipkartSkusPerRequest),
  );
  const pages = await Promise.all(
    batches.map((batch) =>
      requestJson(cfg.http, {
        method: "GET",
        path: `/sellers/listings/v3/${batch.map(encodeURIComponent).join(",")}`,
        schema: listingsSchema,
      }),
    ),
  );
  return pages.flatMap((page) => Object.entries(page.available ?? {}).map(([sku, listing]) => listingOf(sku, listing)));
}

export function flipkartHealth(
  credentials: FlipkartCredentials,
  input: { readonly settings: HttpSettings; readonly now: Date; readonly timeZone: string },
): Promise<HealthResult> {
  const probeHttp = engineHttp(
    { engine: "flipkart_seller", baseUrl: credentials.baseUrl, headers: {} },
    input.settings,
  );
  return health(probeHttp, async () => {
    const http = await flipkartHttp(credentials, input.settings);
    const from = new Date(input.now.getTime() - 86_400_000);
    const page = await requestJson(http, {
      method: "POST",
      path: SHIPMENTS_PATH,
      body: {
        filter: { type: "postDispatch", states: ["SHIPPED", "DELIVERED"], orderDate: { from, to: input.now } },
        pagination: { pageSize: 1 },
      },
      schema: shipmentsSchema,
    });
    return `seller orders readable (${page.shipments.length > 0 ? "orders" : "no orders"} since ${localDate(from, input.timeZone)})`;
  });
}

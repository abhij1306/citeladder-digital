import { LIMITS } from "@citeladder/core";
import { DEFAULT_RETRY, fetchWithRetry } from "@citeladder/ingest";
import type { z } from "zod";
import {
  blankToNull,
  DEFAULT_TIMEOUT_MS,
  EngineHttpError,
  engineHttp,
  health,
  parseBaseUrl,
  requestJson,
  type EngineHttp,
  type Fetch,
  type HealthResult,
  type HttpSettings,
} from "../kit/index.ts";
import {
  catalogItemSchema,
  eventGroupsPageSchema,
  financialEventsPageSchema,
  inventoryPageSchema,
  listingsPageSchema,
  lwaTokenSchema,
  orderItemsPageSchema,
  ordersPageSchema,
  participationsSchema,
  type FeeComponent,
  type ORDER_STATUSES,
} from "./schemas.ts";

export const AMAZON_IN_MARKETPLACE_ID = "A21TJRUUN4KGV";
export const AMAZON_LWA_TOKEN_URL = "https://api.amazon.com/auth/o2/token";

export type AmazonSpCredentials = {
  readonly apiBase: string;
  readonly tokenUrl: string;
  readonly clientId: string;
  readonly clientSecret: string;
  readonly refreshToken: string;
  readonly marketplaceId: string;
};

export type AmazonSpConfig = {
  readonly http: EngineHttp;
  readonly sellerId: string;
  readonly marketplaceId: string;
};

export type SpOrderStatus = (typeof ORDER_STATUSES)[number];

export type SpOrder = {
  readonly orderId: string;
  readonly purchasedAt: Date;
  readonly updatedAt: Date;
  readonly status: SpOrderStatus;
  readonly totalPaise: number | null;
  readonly currency: string | null;
  readonly regionState: string | null;
};

export type SpOrderItem = {
  readonly orderItemId: string;
  readonly asin: string;
  readonly sellerSku: string | null;
  readonly qty: number;
  readonly itemPricePaise: number | null;
};

export type SpInventory = { readonly asin: string; readonly fulfillable: number };

export type SpListing = {
  readonly sku: string;
  readonly asin: string | null;
  readonly statuses: readonly string[];
  readonly title: string | null;
  readonly bulletPoints: readonly string[];
  readonly pricePaise: number | null;
  readonly listPricePaise: number | null;
  readonly merchantQuantity: number | null;
  readonly hasErrors: boolean;
};

export type SpCatalogItem = { readonly asin: string; readonly title: string | null; readonly imageCount: number };

export type SpSettlement = { readonly groupId: string; readonly startedAt: Date | null; readonly endedAt: Date | null };

export type SpFee = { readonly type: string; readonly paise: number };

export type SpLineFees = {
  readonly orderId: string;
  readonly orderItemId: string | null;
  readonly ref: string;
  readonly postedAt: Date;
  readonly fees: readonly SpFee[];
};

export type SpFinancialEvents = {
  readonly shipments: readonly SpLineFees[];
  readonly refunds: readonly SpLineFees[];
  readonly serviceFees: readonly { readonly reason: string | null; readonly fees: readonly SpFee[] }[];
  readonly productAds: readonly { readonly invoiceId: string; readonly postedAt: Date; readonly paise: number }[];
};

const TOKEN_EARLY_REFRESH_MS = 60_000;

function secureUrl(name: string, value: string): string {
  const url = new URL(parseBaseUrl(name, value));
  const local = !url.hostname.includes(".") || url.hostname.endsWith(".test") || url.hostname === "127.0.0.1";
  if (url.protocol !== "https:" && !local) throw new Error(`${name} must use https`);
  return value;
}

export function amazonSpCredentialsFromEnv(env: NodeJS.ProcessEnv, clientSlug: string): AmazonSpCredentials | null {
  const apiBase = blankToNull(env["AMAZON_SP_API_BASE"]);
  const clientId = blankToNull(env["AMAZON_SP_CLIENT_ID"]);
  const clientSecret = blankToNull(env["AMAZON_SP_CLIENT_SECRET"]);
  const refreshToken = blankToNull(env[`AMAZON_SP_REFRESH_TOKEN_${clientSlug.toUpperCase().replaceAll("-", "_")}`]);
  if (apiBase === null || clientId === null || clientSecret === null || refreshToken === null) return null;
  return {
    apiBase: secureUrl("AMAZON_SP_API_BASE", apiBase),
    tokenUrl: secureUrl("AMAZON_SP_LWA_URL", blankToNull(env["AMAZON_SP_LWA_URL"]) ?? AMAZON_LWA_TOKEN_URL),
    clientId,
    clientSecret,
    refreshToken,
    marketplaceId: blankToNull(env["AMAZON_SP_MARKETPLACE_ID"]) ?? AMAZON_IN_MARKETPLACE_ID,
  };
}

async function exchangeToken(credentials: AmazonSpCredentials, settings: HttpSettings) {
  const body = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: credentials.refreshToken,
    client_id: credentials.clientId,
    client_secret: credentials.clientSecret,
  });
  const timeoutMs = settings.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const response = await fetchWithRetry(
    (url, init) => settings.fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) }),
    {
      url: credentials.tokenUrl,
      init: {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded;charset=UTF-8", accept: "application/json" },
        body: body.toString(),
      },
    },
    settings.retry ?? DEFAULT_RETRY,
  );
  settings.logger.info("engine request", {
    engine: "amazon_sp",
    method: "POST",
    path: "lwa token",
    status: response.status,
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new EngineHttpError(response.status, { url: credentials.tokenUrl, body: "" });
  }
  const token = lwaTokenSchema.parse(await response.json());
  return { value: token.access_token, expiresAt: Date.now() + token.expires_in * 1_000 - TOKEN_EARLY_REFRESH_MS };
}

export async function openAmazonSp(
  credentials: AmazonSpCredentials,
  input: { readonly sellerId: string; readonly settings: HttpSettings },
): Promise<AmazonSpConfig> {
  const { settings } = input;
  let token = await exchangeToken(credentials, settings);
  const current = async () => {
    if (Date.now() >= token.expiresAt) token = await exchangeToken(credentials, settings);
    return token.value;
  };
  const withToken: Fetch = async (url, init) => {
    const headers = new Headers(init?.headers);
    headers.set("x-amz-access-token", await current());
    return settings.fetch(url, { ...init, headers });
  };
  return {
    http: engineHttp(
      { engine: "amazon_sp", baseUrl: credentials.apiBase, headers: {} },
      { ...settings, fetch: withToken },
    ),
    sellerId: input.sellerId,
    marketplaceId: credentials.marketplaceId,
  };
}

type Page<T> = { readonly rows: readonly T[]; readonly next: string | null };

async function allPages<T>(fetchPage: (token: string | null) => Promise<Page<T>>): Promise<T[]> {
  const rows: T[] = [];
  const step = async (token: string | null, count: number): Promise<T[]> => {
    const page = await fetchPage(token);
    rows.push(...page.rows);
    if (page.next === null) return rows;
    if (count >= LIMITS.engineListPages) throw new Error(`Amazon SP-API returned more than ${count} pages`);
    return step(page.next, count + 1);
  };
  return step(null, 1);
}

function get<T>(cfg: AmazonSpConfig, input: { path: string; query: [string, string][]; schema: z.ZodType<T> }) {
  return requestJson(cfg.http, { method: "GET", path: input.path, query: input.query, schema: input.schema });
}

function tokenQuery(name: string, token: string | null): [string, string][] {
  return token === null ? [] : [[name, token]];
}

export async function listOrders(cfg: AmazonSpConfig, since: Date): Promise<SpOrder[]> {
  return allPages(async (token) => {
    const page = await get(cfg, {
      path: "/orders/v0/orders",
      query: [
        ["MarketplaceIds", cfg.marketplaceId],
        ["LastUpdatedAfter", since.toISOString()],
        ["MaxResultsPerPage", String(LIMITS.amazonSpPageSize)],
        ...tokenQuery("NextToken", token),
      ],
      schema: ordersPageSchema,
    });
    return {
      next: page.payload.NextToken ?? null,
      rows: page.payload.Orders.map((order) => ({
        orderId: order.AmazonOrderId,
        purchasedAt: new Date(order.PurchaseDate),
        updatedAt: new Date(order.LastUpdateDate),
        status: order.OrderStatus,
        totalPaise: order.OrderTotal?.Amount ?? null,
        currency: order.OrderTotal?.CurrencyCode ?? null,
        regionState: blankToNull(order.ShippingAddress?.StateOrRegion),
      })),
    };
  });
}

export async function orderItems(cfg: AmazonSpConfig, orderId: string): Promise<SpOrderItem[]> {
  return allPages(async (token) => {
    const page = await get(cfg, {
      path: `/orders/v0/orders/${encodeURIComponent(orderId)}/orderItems`,
      query: tokenQuery("NextToken", token),
      schema: orderItemsPageSchema,
    });
    return {
      next: page.payload.NextToken ?? null,
      rows: page.payload.OrderItems.map((item) => ({
        orderItemId: item.OrderItemId,
        asin: item.ASIN,
        sellerSku: item.SellerSKU ?? null,
        qty: item.QuantityOrdered,
        itemPricePaise:
          item.ItemPrice === undefined ? null : item.ItemPrice.Amount - (item.PromotionDiscount?.Amount ?? 0),
      })),
    };
  });
}

export async function listInventory(cfg: AmazonSpConfig): Promise<SpInventory[]> {
  return allPages(async (token) => {
    const page = await get(cfg, {
      path: "/fba/inventory/v1/summaries",
      query: [
        ["details", "true"],
        ["granularityType", "Marketplace"],
        ["granularityId", cfg.marketplaceId],
        ["marketplaceIds", cfg.marketplaceId],
        ...tokenQuery("nextToken", token),
      ],
      schema: inventoryPageSchema,
    });
    return {
      next: page.pagination?.nextToken ?? null,
      rows: page.payload.inventorySummaries.map((row) => ({
        asin: row.asin,
        fulfillable: row.inventoryDetails?.fulfillableQuantity ?? row.totalQuantity ?? 0,
      })),
    };
  });
}

function listPrice(
  values: readonly { value?: number | undefined; value_with_tax?: number | undefined }[] | undefined,
): number | null {
  const first = values?.[0];
  const paise = first?.value_with_tax ?? first?.value ?? null;
  return paise !== null && paise >= 0 ? paise : null;
}

export async function listListings(cfg: AmazonSpConfig): Promise<SpListing[]> {
  return allPages(async (token) => {
    const page = await get(cfg, {
      path: `/listings/2021-08-01/items/${encodeURIComponent(cfg.sellerId)}`,
      query: [
        ["marketplaceIds", cfg.marketplaceId],
        ["includedData", "summaries,attributes,offers,fulfillmentAvailability,issues"],
        ["pageSize", String(LIMITS.amazonSpListingsPageSize)],
        ...tokenQuery("pageToken", token),
      ],
      schema: listingsPageSchema,
    });
    return {
      next: page.pagination?.nextToken ?? null,
      rows: page.items.map((item) => {
        const summary = item.summaries.find((entry) => entry.marketplaceId === cfg.marketplaceId);
        const offer = item.offers.find(
          (entry) => entry.marketplaceId === cfg.marketplaceId && entry.offerType === "B2C",
        );
        const merchant = item.fulfillmentAvailability.find((entry) => entry.fulfillmentChannelCode === "DEFAULT");
        return {
          sku: item.sku,
          asin: summary?.asin ?? null,
          statuses: summary?.status ?? [],
          title: summary?.itemName ?? null,
          bulletPoints: item.attributes?.bullet_point?.map((point) => point.value) ?? [],
          pricePaise: offer?.price.amount ?? null,
          listPricePaise: listPrice(item.attributes?.list_price),
          merchantQuantity: merchant?.quantity ?? null,
          hasErrors: item.issues.some((issue) => issue.severity === "ERROR"),
        };
      }),
    };
  });
}

export async function catalogItem(cfg: AmazonSpConfig, asin: string): Promise<SpCatalogItem> {
  const item = await get(cfg, {
    path: `/catalog/2022-04-01/items/${encodeURIComponent(asin)}`,
    query: [
      ["marketplaceIds", cfg.marketplaceId],
      ["includedData", "summaries,images"],
    ],
    schema: catalogItemSchema,
  });
  const images = item.images.find((entry) => entry.marketplaceId === cfg.marketplaceId)?.images ?? [];
  return {
    asin: item.asin,
    title: item.summaries.find((entry) => entry.marketplaceId === cfg.marketplaceId)?.itemName ?? null,
    imageCount: images.filter((image) => image.variant === "MAIN" || /^PT\d+$/.test(image.variant)).length,
  };
}

export async function listSettlements(cfg: AmazonSpConfig, since: Date): Promise<SpSettlement[]> {
  return allPages(async (token) => {
    const page = await get(cfg, {
      path: "/finances/v0/financialEventGroups",
      query: [
        ["FinancialEventGroupStartedAfter", since.toISOString()],
        ["MaxResultsPerPage", String(LIMITS.amazonSpPageSize)],
        ...tokenQuery("NextToken", token),
      ],
      schema: eventGroupsPageSchema,
    });
    return {
      next: page.payload.NextToken ?? null,
      rows: page.payload.FinancialEventGroupList.map((group) => ({
        groupId: group.FinancialEventGroupId,
        startedAt: group.FinancialEventGroupStart === undefined ? null : new Date(group.FinancialEventGroupStart),
        endedAt: group.FinancialEventGroupEnd === undefined ? null : new Date(group.FinancialEventGroupEnd),
      })),
    };
  });
}

function fees(components: readonly FeeComponent[]): SpFee[] {
  return components.map((fee) => ({ type: fee.FeeType, paise: fee.FeeAmount.CurrencyAmount }));
}

export async function settlementEvents(cfg: AmazonSpConfig, groupId: string): Promise<SpFinancialEvents> {
  const pages = await allPages(async (token) => {
    const page = await get(cfg, {
      path: `/finances/v0/financialEventGroups/${encodeURIComponent(groupId)}/financialEvents`,
      query: [["MaxResultsPerPage", String(LIMITS.amazonSpPageSize)], ...tokenQuery("NextToken", token)],
      schema: financialEventsPageSchema,
    });
    return { next: page.payload.NextToken ?? null, rows: [page.payload.FinancialEvents] };
  });
  return {
    shipments: pages.flatMap((events) =>
      events.ShipmentEventList.flatMap((event) =>
        event.ShipmentItemList.map((item) => ({
          orderId: event.AmazonOrderId,
          orderItemId: item.OrderItemId,
          ref: item.OrderItemId,
          postedAt: new Date(event.PostedDate),
          fees: fees(item.ItemFeeList),
        })),
      ),
    ),
    refunds: pages.flatMap((events) =>
      events.RefundEventList.flatMap((event) =>
        event.ShipmentItemAdjustmentList.flatMap((item) => {
          const ref = item.OrderAdjustmentItemId ?? item.OrderItemId;
          if (ref === undefined) return [];
          return [
            {
              orderId: event.AmazonOrderId,
              orderItemId: item.OrderItemId ?? null,
              ref,
              postedAt: new Date(event.PostedDate),
              fees: fees(item.ItemFeeAdjustmentList),
            },
          ];
        }),
      ),
    ),
    serviceFees: pages.flatMap((events) =>
      events.ServiceFeeEventList.map((event) => ({
        reason: event.FeeReason ?? event.FeeDescription ?? null,
        fees: fees(event.FeeList),
      })),
    ),
    productAds: pages.flatMap((events) =>
      events.ProductAdsPaymentEventList.map((event) => ({
        invoiceId: event.invoiceId,
        postedAt: new Date(event.postedDate),
        paise: event.transactionValue.CurrencyAmount,
      })),
    ),
  };
}

export function amazonSpHealth(cfg: AmazonSpConfig): Promise<HealthResult> {
  return health(cfg.http, async () => {
    const response = await get(cfg, {
      path: "/sellers/v1/marketplaceParticipations",
      query: [],
      schema: participationsSchema,
    });
    const market = response.payload.find((entry) => entry.marketplace.id === cfg.marketplaceId);
    if (market === undefined || !market.participation.isParticipating) {
      throw new Error(`Seller ${cfg.sellerId} does not sell in marketplace ${cfg.marketplaceId}`);
    }
    return `seller ${cfg.sellerId}: selling in ${market.marketplace.countryCode}`;
  });
}

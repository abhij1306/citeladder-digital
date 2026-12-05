import { Hono, type Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { emptyAmazonSp, type AmazonSpData } from "../amazon-sp-data.ts";
import { decodeCursor, encodeCursor, rupees, sumBy, type Platform } from "../platform.ts";
import type { MockStore } from "../store.ts";

export const AMAZON_SP_PREFIX = "/amazon-sp";
const TOKEN_PATH = `${AMAZON_SP_PREFIX}/auth/o2/token`;
const CURRENCY = "INR";
const DEFAULT_PAGE = 100;
const LISTINGS_PAGE = 5;

const ERROR_CODES = new Map<number, string>([
  [400, "InvalidInput"],
  [401, "Unauthorized"],
  [403, "Unauthorized"],
  [404, "NotFound"],
  [429, "QuotaExceeded"],
]);

export const amazonSpPlatform: Platform = {
  prefix: AMAZON_SP_PREFIX,
  authorized: (c) => c.req.path === TOKEN_PATH || (c.req.header("x-amz-access-token") ?? "").startsWith("Atza|"),
  error: (status, message) => ({
    errors: [{ code: ERROR_CODES.get(status) ?? "InternalFailure", message, details: "" }],
  }),
};

type Order = AmazonSpData["orders"][number];
type Fee = { readonly type: string; readonly paise: number };

function fail(c: Context, status: ContentfulStatusCode, message: string) {
  return c.json(amazonSpPlatform.error(status, message), status);
}

function page<T>(c: Context, input: { rows: readonly T[]; size: number; tokenName: string }) {
  const offset = decodeCursor(c.req.query(input.tokenName));
  const end = offset + input.size;
  return { rows: input.rows.slice(offset, end), next: end < input.rows.length ? encodeCursor(end) : undefined };
}

function pageSize(c: Context, name: string, fallback: number): number {
  const asked = Number(c.req.query(name) ?? fallback);
  return Number.isInteger(asked) && asked > 0 ? Math.min(asked, fallback) : fallback;
}

function money(paise: number) {
  return { CurrencyCode: CURRENCY, Amount: rupees(paise) };
}

function currency(paise: number) {
  return { CurrencyCode: CURRENCY, CurrencyAmount: paise / 100 };
}

function feeList(fees: readonly Fee[]) {
  return fees.map((fee) => ({ FeeType: fee.type, FeeAmount: currency(fee.paise) }));
}

function orderJson(order: Order, marketplaceId: string) {
  const quantity = sumBy(order.items, (item) => item.quantity);
  const shipped = order.status === "Shipped";
  return {
    AmazonOrderId: order.amazonOrderId,
    PurchaseDate: order.purchaseDate,
    LastUpdateDate: order.lastUpdateDate,
    OrderStatus: order.status,
    FulfillmentChannel: "AFN",
    SalesChannel: "Amazon.in",
    MarketplaceId: marketplaceId,
    NumberOfItemsShipped: shipped ? quantity : 0,
    NumberOfItemsUnshipped: shipped ? 0 : quantity,
    ...(order.status === "Pending"
      ? {}
      : { OrderTotal: money(sumBy(order.items, (item) => item.itemPricePaise - item.promotionDiscountPaise)) }),
    ShippingAddress: { StateOrRegion: order.stateOrRegion, PostalCode: order.postalCode, CountryCode: "IN" },
    BuyerInfo: { BuyerEmail: order.buyerEmail },
  };
}

function data(store: MockStore): AmazonSpData {
  return store.state().data.amazonSp ?? emptyAmazonSp();
}

function marketplaceOk(c: Context, store: MockStore, name: string): boolean {
  return (c.req.query(name) ?? "").split(",").includes(data(store).marketplaceId);
}

function orderRoutes(app: Hono, store: MockStore) {
  app.get("/orders/v0/orders", (c) => {
    const account = data(store);
    if (!marketplaceOk(c, store, "MarketplaceIds")) return fail(c, 400, "MarketplaceIds is required");
    const after = Date.parse(c.req.query("LastUpdatedAfter") ?? c.req.query("CreatedAfter") ?? "");
    if (Number.isNaN(after)) return fail(c, 400, "LastUpdatedAfter or CreatedAfter is required");
    const rows = account.orders.filter((order) => Date.parse(order.lastUpdateDate) >= after);
    const { rows: shown, next } = page(c, {
      rows,
      size: pageSize(c, "MaxResultsPerPage", DEFAULT_PAGE),
      tokenName: "NextToken",
    });
    return c.json({
      payload: { Orders: shown.map((order) => orderJson(order, account.marketplaceId)), NextToken: next },
    });
  });

  app.get("/orders/v0/orders/:orderId/orderItems", (c) => {
    const order = data(store).orders.find((entry) => entry.amazonOrderId === c.req.param("orderId"));
    if (order === undefined) return fail(c, 404, "Order not found");
    return c.json({
      payload: {
        AmazonOrderId: order.amazonOrderId,
        OrderItems: order.items.map((item) => ({
          ASIN: item.asin,
          SellerSKU: item.sellerSku,
          OrderItemId: item.orderItemId,
          Title: item.title,
          QuantityOrdered: item.quantity,
          QuantityShipped: order.status === "Shipped" ? item.quantity : 0,
          ...(order.status === "Pending"
            ? {}
            : { ItemPrice: money(item.itemPricePaise), PromotionDiscount: money(item.promotionDiscountPaise) }),
        })),
      },
    });
  });
}

function catalogRoutes(app: Hono, store: MockStore) {
  app.get("/fba/inventory/v1/summaries", (c) => {
    const account = data(store);
    if (!marketplaceOk(c, store, "marketplaceIds")) return fail(c, 400, "marketplaceIds is required");
    const { rows, next } = page(c, { rows: account.listings, size: DEFAULT_PAGE, tokenName: "nextToken" });
    return c.json({
      pagination: next === undefined ? {} : { nextToken: next },
      payload: {
        granularity: { granularityType: "Marketplace", granularityId: account.marketplaceId },
        inventorySummaries: rows.map((row) => ({
          asin: row.asin,
          fnSku: `X00${row.asin.slice(-7)}`,
          sellerSku: row.sku,
          condition: "NewItem",
          productName: row.itemName,
          totalQuantity: row.fulfillableQuantity,
          inventoryDetails: { fulfillableQuantity: row.fulfillableQuantity },
        })),
      },
    });
  });

  app.get("/listings/2021-08-01/items/:sellerId", (c) => {
    const account = data(store);
    if (c.req.param("sellerId") !== account.sellerId) return fail(c, 403, "Access to requested resource is denied");
    if (!marketplaceOk(c, store, "marketplaceIds")) return fail(c, 400, "marketplaceIds is required");
    const { rows, next } = page(c, {
      rows: account.listings,
      size: pageSize(c, "pageSize", LISTINGS_PAGE),
      tokenName: "pageToken",
    });
    return c.json({
      numberOfResults: account.listings.length,
      pagination: next === undefined ? {} : { nextToken: next },
      items: rows.map((row) => ({
        sku: row.sku,
        summaries: [
          {
            marketplaceId: account.marketplaceId,
            asin: row.asin,
            productType: "HOME_BED_AND_BATH",
            conditionType: "new_new",
            status: row.statuses,
            itemName: row.itemName,
          },
        ],
        attributes: {
          bullet_point: row.bulletPoints.map((value) => ({ value, marketplace_id: account.marketplaceId })),
          list_price: [
            { value_with_tax: row.listPricePaise / 100, currency: CURRENCY, marketplace_id: account.marketplaceId },
          ],
        },
        offers: [
          {
            marketplaceId: account.marketplaceId,
            offerType: "B2C",
            price: { currencyCode: CURRENCY, amount: rupees(row.pricePaise) },
          },
        ],
        fulfillmentAvailability: [{ fulfillmentChannelCode: "AMAZON_IN" }],
        issues: row.issues,
      })),
    });
  });

  app.get("/catalog/2022-04-01/items/:asin", (c) => {
    const account = data(store);
    const row = account.listings.find((entry) => entry.asin === c.req.param("asin"));
    if (row === undefined) return fail(c, 404, "Requested item not found");
    const variants = Array.from({ length: row.imageCount }, (_, index) =>
      index === 0 ? "MAIN" : `PT${String(index).padStart(2, "0")}`,
    );
    return c.json({
      asin: row.asin,
      summaries: [{ marketplaceId: account.marketplaceId, itemName: row.itemName, brand: "Demo Home Textiles" }],
      images: [
        {
          marketplaceId: account.marketplaceId,
          images: variants.map((variant) => ({
            variant,
            link: `https://m.media-amazon.com/images/I/${row.asin}-${variant}.jpg`,
            height: 1500,
            width: 1500,
          })),
        },
      ],
    });
  });

  app.get("/sellers/v1/marketplaceParticipations", (c) =>
    c.json({
      payload: [
        {
          marketplace: {
            id: data(store).marketplaceId,
            countryCode: "IN",
            name: "Amazon.in",
            defaultCurrencyCode: CURRENCY,
            defaultLanguageCode: "en_IN",
            domainName: "www.amazon.in",
          },
          participation: { isParticipating: true, hasSuspendedListings: false },
          storeName: "Demo Home Textiles",
        },
      ],
    }),
  );
}

function financeRoutes(app: Hono, store: MockStore) {
  app.get("/finances/v0/financialEventGroups", (c) => {
    const after = Date.parse(c.req.query("FinancialEventGroupStartedAfter") ?? "");
    const groups = data(store).settlements.filter((group) => Number.isNaN(after) || Date.parse(group.start) >= after);
    return c.json({
      payload: {
        FinancialEventGroupList: groups.map((group) => ({
          FinancialEventGroupId: group.groupId,
          ProcessingStatus: "Closed",
          FundTransferStatus: "Succeeded",
          FinancialEventGroupStart: group.start,
          FinancialEventGroupEnd: group.end,
        })),
      },
    });
  });

  app.get("/finances/v0/financialEventGroups/:groupId/financialEvents", (c) => {
    const group = data(store).settlements.find((entry) => entry.groupId === c.req.param("groupId"));
    if (group === undefined) return fail(c, 404, "Financial event group not found");
    const { rows, next } = page(c, {
      rows: group.shipments,
      size: pageSize(c, "MaxResultsPerPage", DEFAULT_PAGE),
      tokenName: "NextToken",
    });
    const first = c.req.query("NextToken") === undefined;
    return c.json({
      payload: {
        NextToken: next,
        FinancialEvents: {
          ShipmentEventList: rows.map((event) => ({
            AmazonOrderId: event.amazonOrderId,
            MarketplaceName: "Amazon.in",
            PostedDate: event.postedDate,
            ShipmentItemList: event.items.map((item) => ({
              SellerSKU: item.sellerSku,
              OrderItemId: item.orderItemId,
              QuantityShipped: 1,
              ItemChargeList: [{ ChargeType: "Principal", ChargeAmount: currency(item.principalPaise) }],
              ItemFeeList: feeList(item.fees),
            })),
          })),
          RefundEventList: (first ? group.refunds : []).map((event) => ({
            AmazonOrderId: event.amazonOrderId,
            PostedDate: event.postedDate,
            ShipmentItemAdjustmentList: event.items.map((item) => ({
              OrderItemId: item.orderItemId,
              OrderAdjustmentItemId: `amzn1.adj.${item.orderItemId}`,
              ItemFeeAdjustmentList: feeList(item.fees),
            })),
          })),
          ServiceFeeEventList: (first ? group.serviceFees : []).map((event) => ({
            FeeReason: event.reason,
            FeeList: feeList(event.fees),
          })),
          ProductAdsPaymentEventList: (first ? group.productAds : []).map((event) => ({
            postedDate: event.postedDate,
            transactionType: "Charge",
            invoiceId: event.invoiceId,
            transactionValue: currency(event.paise),
          })),
        },
      },
    });
  });
}

export function amazonSpRoutes(store: MockStore) {
  const app = new Hono();

  app.post("/auth/o2/token", async (c) => {
    const form = await c.req.parseBody();
    if (
      form["grant_type"] !== "refresh_token" ||
      !form["refresh_token"] ||
      !form["client_id"] ||
      !form["client_secret"]
    ) {
      return c.json({ error: "invalid_request", error_description: "refresh_token grant needs its fields" }, 400);
    }
    return c.json({
      access_token: `Atza|mock-${store.nextId()}`,
      token_type: "bearer",
      expires_in: 3600,
      refresh_token: form["refresh_token"],
    });
  });

  orderRoutes(app, store);
  catalogRoutes(app, store);
  financeRoutes(app, store);
  return app;
}

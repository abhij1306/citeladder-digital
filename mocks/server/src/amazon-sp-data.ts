import { z } from "zod";
import type { DemoMarketplaceData } from "../../fixtures/marketplaces.ts";

const instant = z.iso.datetime({ offset: true });
const paise = z.number().int().nonnegative();
const signedPaise = z.number().int();
const fee = z.object({ type: z.string().min(1), paise: signedPaise });

export const amazonSpSchema = z.object({
  sellerId: z.string().min(1),
  marketplaceId: z.string().min(1),
  orders: z.array(
    z.object({
      amazonOrderId: z.string().min(1),
      purchaseDate: instant,
      lastUpdateDate: instant,
      status: z.enum(["Pending", "Unshipped", "Shipped", "Canceled"]),
      stateOrRegion: z.string().min(1),
      postalCode: z.string().min(1),
      buyerEmail: z.string().min(1),
      items: z.array(
        z.object({
          orderItemId: z.string().min(1),
          asin: z.string().min(1),
          sellerSku: z.string().min(1),
          title: z.string().min(1),
          quantity: z.number().int().positive(),
          itemPricePaise: paise,
          promotionDiscountPaise: paise,
        }),
      ),
    }),
  ),
  listings: z.array(
    z.object({
      sku: z.string().min(1),
      asin: z.string().min(1),
      itemName: z.string().min(1),
      statuses: z.array(z.enum(["BUYABLE", "DISCOVERABLE"])),
      pricePaise: paise,
      listPricePaise: paise,
      bulletPoints: z.array(z.string()),
      fulfillableQuantity: z.number().int().nonnegative(),
      imageCount: z.number().int().nonnegative(),
      issues: z.array(z.object({ code: z.string(), severity: z.enum(["ERROR", "WARNING"]), message: z.string() })),
    }),
  ),
  settlements: z.array(
    z.object({
      groupId: z.string().min(1),
      start: instant,
      end: instant,
      shipments: z.array(
        z.object({
          amazonOrderId: z.string().min(1),
          postedDate: instant,
          items: z.array(
            z.object({
              orderItemId: z.string().min(1),
              sellerSku: z.string(),
              principalPaise: paise,
              fees: z.array(fee),
            }),
          ),
        }),
      ),
      refunds: z.array(
        z.object({
          amazonOrderId: z.string().min(1),
          postedDate: instant,
          items: z.array(z.object({ orderItemId: z.string().min(1), fees: z.array(fee) })),
        }),
      ),
      serviceFees: z.array(z.object({ reason: z.string(), fees: z.array(fee) })),
      productAds: z.array(z.object({ invoiceId: z.string().min(1), postedDate: instant, paise: signedPaise })),
    }),
  ),
});

export type AmazonSpData = z.infer<typeof amazonSpSchema>;

export const DEMO_AMAZON_SELLER_ID = "A2DEMOSELLER01";
export const AMAZON_IN = "A21TJRUUN4KGV";

export function emptyAmazonSp(): AmazonSpData {
  return { sellerId: DEMO_AMAZON_SELLER_ID, marketplaceId: AMAZON_IN, orders: [], listings: [], settlements: [] };
}

const SETTLEMENTS = [
  { groupId: "AMZ-STL-2026-11-01", start: "2026-11-01T00:00:00Z", end: "2026-11-15T18:30:00Z" },
  { groupId: "AMZ-STL-2026-11-16", start: "2026-11-15T18:30:00Z", end: "2026-11-30T18:30:00Z" },
] as const;
const DAY_MS = 86_400_000;
const RETURN_POSTED_AT = "2026-11-20T06:00:00Z";
const RETURN_FEES = [
  { type: "Commission", paise: 2_100 },
  { type: "RefundCommission", paise: -420 },
  { type: "ShippingChargeback", paise: -9_000 },
];
const SUBSCRIPTION = {
  reason: "Subscription fee",
  fees: [
    { type: "Subscription", paise: -49_900 },
    { type: "SubscriptionTax", paise: -8_982 },
  ],
};
const UNMATCHED_BUNDLE = { asin: "B0DHTBNDL1", title: "Bed cover and cushion bundle", pricePaise: 1_399_900 };

function utc(iso: string): string {
  return new Date(iso).toISOString();
}

function groupOf(postedAt: string): string {
  const at = new Date(postedAt).getTime();
  const group = SETTLEMENTS.find((entry) => at >= Date.parse(entry.start) && at < Date.parse(entry.end));
  return (group ?? SETTLEMENTS[1]).groupId;
}

function itemIdOf(orderId: string): string {
  return orderId.replaceAll("-", "").slice(3);
}

export function amazonSpFromDemo(demo: DemoMarketplaceData): AmazonSpData {
  const listings = demo.listings.filter((row) => row.channel === "amazon");
  const asinOf = new Map(listings.map((row) => [row.productId, row]));
  const orders = demo.orders.flatMap((order, index) => {
    const listing = asinOf.get(order.productId);
    if (order.channel !== "amazon" || listing === undefined) return [];
    const purchaseDate = utc(order.createdAt);
    return [
      {
        amazonOrderId: order.orderId,
        purchaseDate,
        lastUpdateDate: new Date(Date.parse(purchaseDate) + DAY_MS).toISOString(),
        status: "Shipped" as const,
        stateOrRegion: order.regionState,
        postalCode: String(110_001 + index),
        buyerEmail: `buyer${index + 1}@marketplace.amazon.in`,
        items: [
          {
            orderItemId: itemIdOf(order.orderId),
            asin: listing.channelProductId,
            sellerSku: `DHT-${listing.channelProductId}`,
            title: listing.title,
            quantity: order.qty,
            itemPricePaise: order.pricePaise * order.qty,
            promotionDiscountPaise: 0,
          },
        ],
      },
    ];
  });
  const orderById = new Map(orders.map((order) => [order.amazonOrderId, order]));
  const shipments = demo.fees.flatMap((row) => {
    const order = orderById.get(row.orderId);
    if (row.channel !== "amazon" || order === undefined) return [];
    const [item] = order.items;
    if (item === undefined) return [];
    return [
      {
        group: groupOf(row.postedAt),
        event: {
          amazonOrderId: row.orderId,
          postedDate: utc(row.postedAt),
          items: [
            {
              orderItemId: item.orderItemId,
              sellerSku: item.sellerSku,
              principalPaise: item.itemPricePaise,
              fees: [
                { type: "Commission", paise: -row.commissionPaise },
                { type: "FixedClosingFee", paise: -row.fixedFeePaise },
                { type: "FBAWeightBasedFee", paise: -row.shippingPaise },
                { type: "CommissionTax", paise: -row.taxOnFeesPaise },
              ],
            },
          ],
        },
      },
    ];
  });
  const returned = shipments[0]?.event;
  const refunds = (groupId: string) =>
    returned === undefined || groupId !== SETTLEMENTS[1].groupId
      ? []
      : [
          {
            amazonOrderId: returned.amazonOrderId,
            postedDate: RETURN_POSTED_AT,
            items: returned.items.map((item) => ({ orderItemId: item.orderItemId, fees: RETURN_FEES })),
          },
        ];
  const serviceFees = (groupId: string) => (groupId === SETTLEMENTS[0].groupId ? [SUBSCRIPTION] : []);
  const adSpend = (groupId: string) =>
    demo.adDays
      .filter((day) => day.platform === "amazon_ads" && groupOf(`${day.date}T12:00:00+05:30`) === groupId)
      .reduce((total, day) => total + day.spendPaise, 0);
  return {
    ...emptyAmazonSp(),
    orders,
    listings: [
      ...listings.map((row) => ({
        sku: `DHT-${row.channelProductId}`,
        asin: row.channelProductId,
        itemName: row.title,
        statuses: row.stock > 0 ? (["BUYABLE", "DISCOVERABLE"] as const) : (["DISCOVERABLE"] as const),
        pricePaise: row.pricePaise,
        listPricePaise: row.mrpPaise,
        bulletPoints: [...row.bulletPoints],
        fulfillableQuantity: row.stock,
        imageCount: row.imageCount,
        issues: [],
      })),
      {
        sku: `DHT-${UNMATCHED_BUNDLE.asin}`,
        asin: UNMATCHED_BUNDLE.asin,
        itemName: UNMATCHED_BUNDLE.title,
        statuses: ["BUYABLE", "DISCOVERABLE"] as const,
        pricePaise: UNMATCHED_BUNDLE.pricePaise,
        listPricePaise: UNMATCHED_BUNDLE.pricePaise,
        bulletPoints: [],
        fulfillableQuantity: 5,
        imageCount: 3,
        issues: [],
      },
    ].map((row) => ({ ...row, statuses: [...row.statuses] })),
    settlements: SETTLEMENTS.map((group) => ({
      ...group,
      shipments: shipments.filter((entry) => entry.group === group.groupId).map((entry) => entry.event),
      refunds: refunds(group.groupId),
      serviceFees: serviceFees(group.groupId),
      productAds: [{ invoiceId: `INV-${group.groupId}`, postedDate: group.end, paise: -adSpend(group.groupId) }],
    })),
  };
}

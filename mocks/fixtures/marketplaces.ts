import { DEMO_SEED, PRODUCTS } from "./demo-spec.ts";
import { shopifyProductId } from "./generate.ts";
import { createRng, splitInt, type Rng } from "./rng.ts";

export type MarketplaceChannel = "amazon" | "flipkart" | "blinkit" | "zepto" | "instamart" | "myntra" | "nykaa";
export type MarketplaceAdPlatform = "amazon_ads" | "flipkart_ads";
type ListingStatus = "active" | "out_of_stock";

export type DemoChannelOrder = {
  readonly orderId: string;
  readonly channel: MarketplaceChannel;
  readonly createdAt: string;
  readonly regionState: string;
  readonly productId: string;
  readonly qty: number;
  readonly pricePaise: number;
};

export type DemoMarketplaceFee = {
  readonly feeId: string;
  readonly channel: MarketplaceChannel;
  readonly orderId: string;
  readonly lineNo: number;
  readonly postedAt: string;
  readonly commissionPaise: number;
  readonly fixedFeePaise: number;
  readonly shippingPaise: number;
  readonly taxOnFeesPaise: number;
};

export type DemoProductChannelMap = {
  readonly channel: MarketplaceChannel;
  readonly channelProductId: string;
  readonly productId: string | null;
  readonly matchStatus: "confirmed" | "suggested" | "unmatched";
};

export type DemoListing = {
  readonly channel: MarketplaceChannel;
  readonly productId: string;
  readonly channelProductId: string;
  readonly pricePaise: number;
  readonly mrpPaise: number;
  readonly stock: number;
  readonly status: ListingStatus;
  readonly available: boolean;
  readonly title: string;
  readonly bulletPoints: readonly string[];
  readonly imageCount: number;
  readonly observedAt: string;
};

export type DemoMarketplaceCampaign = {
  readonly platform: MarketplaceAdPlatform;
  readonly campaignId: string;
  readonly name: string;
  readonly objective: string;
  readonly status: "live";
  readonly dailyBudgetPaise: number;
};

type MetricsDay = {
  readonly platform: MarketplaceAdPlatform;
  readonly campaignId: string;
  readonly date: string;
  readonly spendPaise: number;
  readonly impressions: number;
  readonly clicks: number;
  readonly platformOrders: number;
  readonly platformRevenuePaise: number;
};

export type DemoMarketplaceAdDay = MetricsDay & { readonly adId: string; readonly productId: string };
export type DemoSearchTermDay = MetricsDay & { readonly searchTerm: string };

export type DemoMarketplaceData = {
  readonly orders: readonly DemoChannelOrder[];
  readonly fees: readonly DemoMarketplaceFee[];
  readonly productMap: readonly DemoProductChannelMap[];
  readonly listings: readonly DemoListing[];
  readonly campaigns: readonly DemoMarketplaceCampaign[];
  readonly adDays: readonly DemoMarketplaceAdDay[];
  readonly searchTerms: readonly DemoSearchTermDay[];
};

type SaleSpec = {
  readonly product: number;
  readonly price: number;
  readonly units: number;
  readonly lastFortnightUnits: number;
};

type ChannelSpec = {
  readonly channel: MarketplaceChannel;
  readonly prefix: string;
  readonly commissionRate: number;
  readonly fixedFee: number;
  readonly shipping: { readonly heavy: number; readonly light: number };
  readonly bullets: number;
  readonly images: number;
  readonly states: readonly string[];
  readonly sales: readonly SaleSpec[];
};

type AdSpec = {
  readonly platform: MarketplaceAdPlatform;
  readonly campaignId: string;
  readonly adId: string;
  readonly name: string;
  readonly product: number;
  readonly dailyBudget: number;
  readonly spend: number;
  readonly orders: number;
  readonly sales: number;
};

type SearchTermSpec = {
  readonly campaignId: string;
  readonly term: string;
  readonly spend: number;
  readonly orders: number;
  readonly sales: number;
};

const PAISE = 100;
const GST_ON_FEES = 0.18;
const HEAVY_MRP = 5_000;
const CPC = 14;
const IMPRESSIONS_PER_CLICK = 180;
const NOVEMBER_DAYS = Array.from({ length: 30 }, (_, index) => `2026-11-${String(index + 1).padStart(2, "0")}`);
const FORTNIGHT = 14;
const LISTING_STOCK = 40;
const OBSERVED_AT = "2026-11-30T22:00:00+05:30";

const AC_BLANKET = 6;
const CUSHIONS = 4;
const PATHWAY = 7;
const CECILIA = 5;
const KELP = 2;

const METRO_STATES = ["Delhi", "Karnataka", "Maharashtra"] as const;
const STATES = [
  ...METRO_STATES,
  "Tamil Nadu",
  "Telangana",
  "Gujarat",
  "West Bengal",
  "Uttar Pradesh",
  "Haryana",
  "Kerala",
] as const;

const even = (product: number, price: number, units: number): SaleSpec => ({
  product,
  price,
  units,
  lastFortnightUnits: Math.round((units * FORTNIGHT) / NOVEMBER_DAYS.length),
});

export const MARKETPLACE_SCENARIOS = {
  lossOnAmazon: { channel: "amazon", productId: shopifyProductId(KELP) },
  lowStockWithAds: { channel: "amazon", productId: shopifyProductId(AC_BLANKET), stock: 12, days: 4 },
  priceGap: { channel: "flipkart", productId: shopifyProductId(CUSHIONS), pricePaise: 169_900 },
  wastedSearchTerms: ["free bed sheet", "cotton bedsheet double cheap", "sofa cushion"],
} as const;

export const MARKETPLACE_CHANNEL_SPECS: readonly ChannelSpec[] = [
  {
    channel: "amazon",
    prefix: "403",
    commissionRate: 0.17,
    fixedFee: 61,
    shipping: { heavy: 250, light: 90 },
    bullets: 5,
    images: 7,
    states: STATES,
    sales: [
      even(PATHWAY, 10_499, 8),
      even(0, 12_499, 12),
      even(1, 12_499, 4),
      even(KELP, 12_499, 6),
      even(3, 2_299, 30),
      even(CUSHIONS, 1_849, 55),
      even(CECILIA, 11_499, 2),
      { product: AC_BLANKET, price: 1_699, units: 70, lastFortnightUnits: 42 },
    ],
  },
  {
    channel: "flipkart",
    prefix: "OD",
    commissionRate: 0.15,
    fixedFee: 70,
    shipping: { heavy: 200, light: 80 },
    bullets: 3,
    images: 5,
    states: STATES,
    sales: [even(CUSHIONS, 1_699, 40), even(3, 2_349, 20), even(AC_BLANKET, 1_649, 30), even(0, 12_499, 2)],
  },
  {
    channel: "blinkit",
    prefix: "BLK",
    commissionRate: 0.25,
    fixedFee: 0,
    shipping: { heavy: 0, light: 0 },
    bullets: 0,
    images: 4,
    states: METRO_STATES,
    sales: [even(CUSHIONS, 1_999, 12), even(AC_BLANKET, 1_799, 14)],
  },
  {
    channel: "zepto",
    prefix: "ZPT",
    commissionRate: 0.25,
    fixedFee: 0,
    shipping: { heavy: 0, light: 0 },
    bullets: 0,
    images: 4,
    states: METRO_STATES,
    sales: [even(CUSHIONS, 1_999, 8), even(3, 2_499, 5)],
  },
  {
    channel: "instamart",
    prefix: "IM",
    commissionRate: 0.25,
    fixedFee: 0,
    shipping: { heavy: 0, light: 0 },
    bullets: 0,
    images: 4,
    states: METRO_STATES,
    sales: [even(AC_BLANKET, 1_799, 6), even(CUSHIONS, 1_999, 4)],
  },
];

const AD_SPECS: readonly AdSpec[] = [
  {
    platform: "amazon_ads",
    campaignId: "310000000001",
    adId: "320000000001",
    name: "SP | Zig Zag Kelp Brown | manual",
    product: KELP,
    dailyBudget: 1_500,
    spend: 34_000,
    orders: 4,
    sales: 49_996,
  },
  {
    platform: "amazon_ads",
    campaignId: "310000000002",
    adId: "320000000002",
    name: "SP | AC blanket | auto",
    product: AC_BLANKET,
    dailyBudget: 400,
    spend: 9_000,
    orders: 31,
    sales: 52_669,
  },
  {
    platform: "amazon_ads",
    campaignId: "310000000003",
    adId: "320000000003",
    name: "SP | Cushion covers | manual",
    product: CUSHIONS,
    dailyBudget: 300,
    spend: 6_000,
    orders: 18,
    sales: 33_282,
  },
  {
    platform: "flipkart_ads",
    campaignId: "FKA-CUSHION-01",
    adId: "FKA-CUSHION-01-PLA",
    name: "PLA | Cushion covers",
    product: CUSHIONS,
    dailyBudget: 150,
    spend: 3_000,
    orders: 9,
    sales: 15_291,
  },
];

const SEARCH_TERM_SPECS: readonly SearchTermSpec[] = [
  { campaignId: "310000000001", term: "king size bed cover set", spend: 14_000, orders: 3, sales: 37_497 },
  { campaignId: "310000000001", term: "brown knitted bed cover", spend: 6_000, orders: 1, sales: 12_499 },
  { campaignId: "310000000001", term: "free bed sheet", spend: 2_400, orders: 0, sales: 0 },
  { campaignId: "310000000001", term: "cotton bedsheet double cheap", spend: 1_850, orders: 0, sales: 0 },
  { campaignId: "310000000003", term: "cushion cover set of 5", spend: 3_600, orders: 14, sales: 25_886 },
  { campaignId: "310000000003", term: "sofa cushion", spend: 1_200, orders: 0, sales: 0 },
];

function product(index: number) {
  const spec = PRODUCTS[index];
  if (spec === undefined) throw new Error(`demo product ${index} is not defined`);
  return spec;
}

function digits(rng: Rng, length: number): string {
  return Array.from({ length }, () => String(rng.int(10))).join("");
}

function orderIdOf(spec: ChannelSpec, rng: Rng): string {
  switch (spec.channel) {
    case "amazon":
      return `${spec.prefix}-${digits(rng, 7)}-${digits(rng, 7)}`;
    case "flipkart":
      return `${spec.prefix}${digits(rng, 18)}`;
    case "blinkit":
    case "zepto":
    case "instamart":
    case "myntra":
    case "nykaa":
      return `${spec.prefix}${digits(rng, 10)}`;
    default: {
      const unreachable: never = spec.channel;
      return unreachable;
    }
  }
}

function channelProductIdOf(channel: MarketplaceChannel, index: number): string {
  const serial = String(index + 1).padStart(5, "0");
  switch (channel) {
    case "amazon":
      return `B0DHT${serial}`;
    case "flipkart":
      return `BDCFDHT${serial.padStart(9, "0")}`;
    case "blinkit":
    case "zepto":
    case "instamart":
    case "myntra":
    case "nykaa":
      return `${channel.toUpperCase()}-DHT-${serial}`;
    default: {
      const unreachable: never = channel;
      return unreachable;
    }
  }
}

function saleDays(sale: SaleSpec): string[] {
  const early = NOVEMBER_DAYS.slice(0, NOVEMBER_DAYS.length - FORTNIGHT);
  const late = NOVEMBER_DAYS.slice(-FORTNIGHT);
  const spread = (days: readonly string[], units: number) =>
    splitInt(
      units,
      days.map(() => 1),
    ).flatMap((count, index) => Array.from({ length: count }, () => days[index] ?? ""));
  return [...spread(early, sale.units - sale.lastFortnightUnits), ...spread(late, sale.lastFortnightUnits)];
}

function timeOn(day: string, rng: Rng): string {
  const minutes = 9 * 60 + rng.int(14 * 60);
  const hh = String(Math.floor(minutes / 60)).padStart(2, "0");
  const mm = String(minutes % 60).padStart(2, "0");
  return `${day}T${hh}:${mm}:00+05:30`;
}

function channelOrders(spec: ChannelSpec, rng: Rng): DemoChannelOrder[] {
  return spec.sales
    .flatMap((sale) => saleDays(sale).map((day) => ({ sale, day })))
    .map(({ sale, day }) => ({
      orderId: orderIdOf(spec, rng),
      channel: spec.channel,
      createdAt: timeOn(day, rng),
      regionState: spec.states[rng.int(spec.states.length)] ?? "Maharashtra",
      productId: shopifyProductId(sale.product),
      qty: 1,
      pricePaise: sale.price * PAISE,
    }))
    .toSorted(
      (left, right) => left.createdAt.localeCompare(right.createdAt) || left.orderId.localeCompare(right.orderId),
    );
}

function feeOf(spec: ChannelSpec, order: DemoChannelOrder): DemoMarketplaceFee {
  const index = PRODUCTS.findIndex((_, position) => shopifyProductId(position) === order.productId);
  const heavy = product(index).mrp > HEAVY_MRP;
  const commission = Math.round(order.pricePaise * order.qty * spec.commissionRate);
  const fixed = spec.fixedFee * PAISE;
  const shipping = (heavy ? spec.shipping.heavy : spec.shipping.light) * PAISE;
  return {
    feeId: `${order.orderId}:1`,
    channel: spec.channel,
    orderId: order.orderId,
    lineNo: 1,
    postedAt: order.createdAt,
    commissionPaise: commission,
    fixedFeePaise: fixed,
    shippingPaise: shipping,
    taxOnFeesPaise: Math.round((commission + fixed + shipping) * GST_ON_FEES),
  };
}

function listingsOf(spec: ChannelSpec): DemoListing[] {
  return spec.sales.map((sale) => {
    const low = spec.channel === "amazon" && sale.product === AC_BLANKET;
    return listing(spec, {
      index: sale.product,
      pricePaise: sale.price * PAISE,
      stock: low ? MARKETPLACE_SCENARIOS.lowStockWithAds.stock : LISTING_STOCK,
    });
  });
}

function listing(
  spec: ChannelSpec,
  input: { readonly index: number; readonly pricePaise: number; readonly stock: number },
): DemoListing {
  const item = product(input.index);
  return {
    channel: spec.channel,
    productId: shopifyProductId(input.index),
    channelProductId: channelProductIdOf(spec.channel, input.index),
    pricePaise: input.pricePaise,
    mrpPaise: item.mrp * PAISE,
    stock: input.stock,
    status: input.stock === 0 ? "out_of_stock" : "active",
    available: input.stock > 0,
    title: item.title,
    bulletPoints: Array.from({ length: spec.bullets }, (_, position) => `${item.type}: feature ${position + 1}`),
    imageCount: spec.images,
    observedAt: OBSERVED_AT,
  };
}

function spreadMetrics(totals: { readonly spend: number; readonly orders: number; readonly sales: number }) {
  const ones = NOVEMBER_DAYS.map(() => 1);
  const spend = splitInt(totals.spend * PAISE, ones);
  const orders = splitInt(totals.orders, ones).toReversed();
  const unitPaise = totals.orders === 0 ? 0 : (totals.sales * PAISE) / totals.orders;
  return NOVEMBER_DAYS.map((date, index) => {
    const spendPaise = spend[index] ?? 0;
    const clicks = Math.round(spendPaise / (CPC * PAISE));
    const platformOrders = orders[index] ?? 0;
    return {
      date,
      spendPaise,
      impressions: clicks * IMPRESSIONS_PER_CLICK,
      clicks,
      platformOrders,
      platformRevenuePaise: Math.round(platformOrders * unitPaise),
    };
  });
}

function channelSpec(channel: MarketplaceChannel): ChannelSpec {
  const spec = MARKETPLACE_CHANNEL_SPECS.find((entry) => entry.channel === channel);
  if (spec === undefined) throw new Error(`demo channel ${channel} is not defined`);
  return spec;
}

function platformOfCampaign(campaignId: string): MarketplaceAdPlatform {
  const ad = AD_SPECS.find((spec) => spec.campaignId === campaignId);
  if (ad === undefined) throw new Error(`demo marketplace campaign ${campaignId} is not defined`);
  return ad.platform;
}

export function generateMarketplaceDemo(seed: number = DEMO_SEED + 1): DemoMarketplaceData {
  const rng = createRng(seed);
  const perChannel = MARKETPLACE_CHANNEL_SPECS.map((spec) => ({ spec, orders: channelOrders(spec, rng) }));
  const listings = [
    ...MARKETPLACE_CHANNEL_SPECS.flatMap(listingsOf),
    listing(channelSpec("flipkart"), {
      index: CECILIA,
      pricePaise: 11_499 * PAISE,
      stock: 0,
    }),
  ];
  return {
    orders: perChannel.flatMap(({ orders }) => orders),
    fees: perChannel.flatMap(({ spec, orders }) => orders.map((order) => feeOf(spec, order))),
    productMap: [
      ...listings.map((row) => ({
        channel: row.channel,
        channelProductId: row.channelProductId,
        productId: row.productId,
        matchStatus: "confirmed" as const,
      })),
      {
        channel: "flipkart",
        channelProductId: channelProductIdOf("flipkart", KELP),
        productId: shopifyProductId(KELP),
        matchStatus: "suggested",
      },
      { channel: "amazon", channelProductId: "B0DHTBNDL1", productId: null, matchStatus: "unmatched" },
    ],
    listings,
    campaigns: AD_SPECS.map((ad) => ({
      platform: ad.platform,
      campaignId: ad.campaignId,
      name: ad.name,
      objective: ad.platform === "amazon_ads" ? "SPONSORED_PRODUCTS" : "PRODUCT_LISTING_ADS",
      status: "live",
      dailyBudgetPaise: ad.dailyBudget * PAISE,
    })),
    adDays: AD_SPECS.flatMap((ad) =>
      spreadMetrics(ad).map((day) => ({
        platform: ad.platform,
        campaignId: ad.campaignId,
        adId: ad.adId,
        productId: shopifyProductId(ad.product),
        ...day,
      })),
    ),
    searchTerms: SEARCH_TERM_SPECS.flatMap((term) =>
      spreadMetrics(term).map((day) => ({
        platform: platformOfCampaign(term.campaignId),
        campaignId: term.campaignId,
        searchTerm: term.term,
        ...day,
      })),
    ),
  };
}

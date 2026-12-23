import { parseDataset, type MockDataset } from "../server/src/dataset.ts";
import {
  ACCOUNTS,
  CITELADDER_WEEKS,
  CITIES,
  CONTACTS,
  COUPONS,
  DEMO_MONTHS,
  DEMO_SEED,
  FLOWS,
  ENGINE_CAMPAIGNS,
  FATIGUE_START,
  GOOGLE_CAMPAIGNS,
  META_CAMPAIGNS,
  META_RETARGETING,
  META_PAST_ADS,
  META_REACH_NOVEMBER,
  PAST_ADS_END,
  type PastAdSpec,
  MONTH_FACTORS,
  NOVEMBER_BUCKETS,
  NOVEMBER_MESSAGING,
  PRODUCTS,
  RETURNS_WINDOW,
  SEARCH_TERMS,
  SEGMENTS,
  SOCIAL_NOVEMBER,
  SOCIAL_POST_MINUTES,
  SOCIAL_POST_WEEKDAYS,
  SOCIAL_REELS,
  TOPICS,
  UPCOMING_SOCIAL_POSTS,
  type BucketSpec,
  type CampaignSpec,
  type CreativeCurve,
  type DemoCampaign,
  type DemoSegment,
  type MessagingSpec,
} from "./demo-spec.ts";
import { createRng, shuffle, splitInt, type Rng } from "./rng.ts";

export type DemoData = {
  readonly dataset: MockDataset;
  readonly campaigns: readonly DemoCampaign[];
  readonly costSheet: readonly { readonly sku: string; readonly costPaise: number }[];
  readonly segments: readonly DemoSegment[];
  readonly messaging: readonly DemoMessagingDay[];
  readonly socialPosts: readonly DemoSocialPost[];
  readonly flows: readonly DemoFlowRecord[];
};

export type DemoFlowRecord =
  | {
      readonly kind: "flow";
      readonly workflowId: string;
      readonly flowRef: string;
      readonly name: string;
      readonly active: boolean;
      readonly template: "abandoned_checkout" | "welcome_series";
      readonly params: Readonly<Record<string, string | number>>;
      readonly webhookPath: null;
    }
  | {
      readonly kind: "step_day";
      readonly flowRef: string;
      readonly stepRef: string;
      readonly date: string;
      readonly entered: number;
      readonly completed: number;
    };

export type DemoSocialPost = {
  readonly postId: string;
  readonly channel: "instagram";
  readonly title: string;
  readonly campaignRef: string | null;
  readonly scheduledAt: string;
  readonly publishedAt: string | null;
  readonly reach: number | null;
  readonly clicks: number | null;
};

export type DemoMessagingDay = {
  readonly channel: MessagingSpec["channel"];
  readonly campaignRef: string;
  readonly date: string;
  readonly sent: number;
  readonly delivered: number;
  readonly opened: number;
  readonly clicked: number;
  readonly orders: number;
  readonly revenuePaise: number;
  readonly costPaise: number;
};

type Dataset = MockDataset;
type Shopify = Dataset["shopify"];
type OrderStatus = "paid" | "voided" | "refunded" | "partially_refunded";
type Draft = {
  readonly at: number;
  readonly bucket: BucketSpec;
  readonly product: number;
  readonly amountPaise: number;
  readonly qty: number;
  readonly refundQty: number;
  readonly status: OrderStatus;
};
type AdDay = {
  readonly adId: string;
  readonly date: string;
  readonly spendPaise: number;
  readonly impressions: number;
  readonly clicks: number;
  readonly purchases: number;
  readonly valuePaise: number;
};

const PAISE = 100;
const DAY_MS = 86_400_000;
const IST_MS = 330 * 60_000;
const NOVEMBER = DEMO_MONTHS.length - 1;
const CANCELLED_IN_NOVEMBER = 4;
const MAX_FULL_RETURNS = 31;
const MAX_BULK_QTY = 13;
const GOOGLE_CHANNEL_TYPES = new Map<string, "SHOPPING" | "SEARCH" | "VIDEO">([
  ["SHOPPING", "SHOPPING"],
  ["SEARCH", "SEARCH"],
  ["VIDEO", "VIDEO"],
]);

function bucketOf(key: string): BucketSpec {
  const bucket = NOVEMBER_BUCKETS.find((entry) => entry.key === key);
  if (bucket === undefined) throw new RangeError(`unknown bucket ${key}`);
  return bucket;
}

function istMs(day: string, minutes = 0): number {
  return Date.parse(`${day}T00:00:00+05:30`) + minutes * 60_000;
}

function toIst(ms: number): string {
  return `${new Date(ms + IST_MS).toISOString().slice(0, 19)}+05:30`;
}

function daysOf(month: string): string[] {
  const [year = 0, mon = 0] = month.split("-").map(Number);
  const count = new Date(Date.UTC(year, mon, 0)).getUTCDate();
  return Array.from({ length: count }, (_, index) => `${month}-${String(index + 1).padStart(2, "0")}`);
}

const allDays = DEMO_MONTHS.flatMap(daysOf);

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function scaled(value: number, month: number): number {
  return month === NOVEMBER ? value : Math.round(value * (MONTH_FACTORS[month] ?? 1));
}

function weights(count: number, rng: Rng): number[] {
  return Array.from({ length: count }, () => rng.between(0.7, 1.3));
}

function at<T>(items: readonly T[], index: number): T {
  const item = items[index];
  if (item === undefined) throw new RangeError(`index ${index} out of range`);
  return item;
}

function monthDrafts(month: number, rng: Rng): Draft[] {
  const days = daysOf(at(DEMO_MONTHS, month));
  const buckets = NOVEMBER_BUCKETS.map((bucket) => ({
    bucket,
    orders: scaled(bucket.orders, month),
    rupees: scaled(bucket.rupees, month),
  }));
  const total = buckets.reduce((sum, entry) => sum + entry.orders, 0);
  const counts = splitInt(
    total,
    PRODUCTS.map((product) => product.weight),
  );
  const products = shuffle(
    counts.flatMap((count, product) => Array.from({ length: count }, () => product)),
    rng,
  );
  let cursor = 0;
  return buckets.flatMap(({ bucket, orders, rupees }) => {
    const chosen = products.slice(cursor, cursor + orders);
    cursor += orders;
    const amounts = splitInt(
      rupees,
      chosen.map((product) => at(PRODUCTS, product).mrp),
    );
    const perDay = splitInt(orders, weights(days.length, rng));
    const orderDays = perDay.flatMap((count, day) => Array.from({ length: count }, () => at(days, day)));
    return chosen.map((product, index) => ({
      at: istMs(at(orderDays, index), 480 + rng.int(960)),
      bucket,
      product,
      amountPaise: at(amounts, index) * PAISE,
      qty: 1,
      refundQty: 0,
      status: "paid" as const,
    }));
  });
}

function cancelledDrafts(rng: Rng): Draft[] {
  const days = daysOf(at(DEMO_MONTHS, NOVEMBER));
  return Array.from({ length: CANCELLED_IN_NOVEMBER }, (_, index) => ({
    at: istMs(at(days, rng.int(days.length)), 600 + index),
    bucket: bucketOf("meta_ac"),
    product: index % PRODUCTS.length,
    amountPaise: at(PRODUCTS, index % PRODUCTS.length).mrp * PAISE,
    qty: 1,
    refundQty: 0,
    status: "voided" as const,
  }));
}

function bestReturns(sold: number, rate: number): { readonly full: number; readonly bulk: number } {
  const options = Array.from({ length: MAX_FULL_RETURNS * MAX_BULK_QTY }, (_, index) => ({
    full: index % MAX_FULL_RETURNS,
    bulk: Math.floor(index / MAX_FULL_RETURNS),
  }));
  const error = (option: { full: number; bulk: number }) => {
    const returned = option.full + (option.bulk > 0 ? 1 : 0);
    const units = sold + option.full + option.bulk;
    return units === 0 ? 1 : Math.abs(returned / units - rate);
  };
  return options.reduce((best, option) => (error(option) < error(best) - 1e-9 ? option : best));
}

function returnDrafts(base: readonly Draft[]): Draft[] {
  const from = istMs(RETURNS_WINDOW.from);
  const to = istMs(RETURNS_WINDOW.to);
  return PRODUCTS.flatMap((product, index) => {
    const sold = base
      .filter((draft) => draft.product === index && draft.at >= from && draft.at < to)
      .reduce((sum, draft) => sum + draft.qty, 0);
    const { full, bulk } = bestReturns(sold, product.returnRate);
    const make = (qty: number, n: number): Draft => ({
      at: istMs("2026-09-05", 600 + index * 7 + n * 1_440),
      bucket: bucketOf("direct"),
      product: index,
      amountPaise: product.mrp * PAISE * qty,
      qty,
      refundQty: 1,
      status: qty === 1 ? "refunded" : "partially_refunded",
    });
    return [...Array.from({ length: full }, (_, n) => make(1, n)), ...(bulk > 0 ? [make(bulk, full)] : [])];
  });
}

function upperBound(sorted: readonly number[], value: number): number {
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (at(sorted, mid) <= value) low = mid + 1;
    else high = mid;
  }
  return low;
}

function customers(rng: Rng): Shopify["customers"] {
  const oldFrom = istMs("2023-01-01");
  const november = istMs("2026-11-01");
  const december = istMs("2026-12-01");
  const oldCount = CONTACTS.total - CONTACTS.novemberNew;
  const times = [
    ...Array.from({ length: oldCount }, () => Math.floor(rng.between(oldFrom, november))),
    ...Array.from({ length: CONTACTS.novemberNew }, () => Math.floor(rng.between(november, december))),
  ].toSorted((left, right) => left - right);
  const oldIndexes = Array.from({ length: oldCount }, (_, index) => index);
  const newIndexes = shuffle(
    Array.from({ length: CONTACTS.novemberNew }, (_, index) => oldCount + index),
    rng,
  );
  const email = new Set([
    ...newIndexes.slice(0, CONTACTS.novemberOptedIn),
    ...shuffle(oldIndexes, rng).slice(0, CONTACTS.email - CONTACTS.novemberOptedIn),
  ]);
  const whatsapp = new Set([
    ...newIndexes.slice(0, CONTACTS.novemberWhatsapp),
    ...shuffle(oldIndexes, rng).slice(0, CONTACTS.whatsapp - CONTACTS.novemberWhatsapp),
  ]);
  const consent = (subscribed: boolean) => {
    if (subscribed) return "subscribed" as const;
    return rng.next() < 0.1 ? ("unsubscribed" as const) : ("not_subscribed" as const);
  };
  return times.map((ms, index) => {
    const number = 10_001 + index;
    const emailConsent = consent(email.has(index));
    const smsConsent = consent(whatsapp.has(index));
    const asked = emailConsent !== "not_subscribed" || smsConsent !== "not_subscribed";
    return {
      id: String(7_000_100_001 + index),
      firstName: "Customer",
      lastName: String(number),
      email: `customer${number}@example.invalid`,
      phone: `+91900${String(number).padStart(7, "0")}`,
      city: at(CITIES, index % CITIES.length),
      createdAt: toIst(ms),
      emailConsent,
      smsConsent,
      consentUpdatedAt: asked ? toIst(ms) : null,
    };
  });
}

function orders(drafts: readonly Draft[], people: Shopify["customers"], rng: Rng): Shopify["orders"] {
  const customerTimes = people.map((person) => Date.parse(person.createdAt));
  return drafts
    .toSorted((left, right) => left.at - right.at)
    .map((draft, index) => {
      const product = at(PRODUCTS, draft.product);
      const known = upperBound(customerTimes, draft.at);
      const customer = known === 0 ? undefined : people[rng.int(known)];
      const discounts = draft.bucket.landing.codes.map((code) => ({
        code,
        amountPaise: COUPONS[code].rupees * PAISE,
        type: COUPONS[code].type,
      }));
      const unitPaise = (draft.amountPaise + discounts.reduce((sum, code) => sum + code.amountPaise, 0)) / draft.qty;
      const lineId = String(9_200_000_001 + index);
      const query = draft.bucket.landing.query;
      return {
        id: String(6_100_000_001 + index),
        number: 1_001 + index,
        createdAt: toIst(draft.at),
        cancelledAt: draft.status === "voided" ? toIst(draft.at + 2 * 3_600_000) : null,
        closedAt: draft.status === "paid" ? toIst(draft.at + 5 * DAY_MS) : null,
        financialStatus: draft.status,
        customerId: customer?.id ?? null,
        checkoutToken: `ck-${String(index + 1).padStart(6, "0")}`,
        sourceName: "web",
        landingSite: `/products/${product.handle}${query === null ? "" : `?${query}`}`,
        referringSite: draft.bucket.landing.referrer,
        discountCodes: discounts,
        lines: [
          {
            id: lineId,
            productId: shopifyProductId(draft.product),
            variantId: String(8_100_000_101 + draft.product),
            title: product.title,
            sku: skuOf(draft.product),
            quantity: draft.qty,
            pricePaise: unitPaise,
          },
        ],
        refunds:
          draft.refundQty === 0
            ? []
            : [
                {
                  id: String(9_300_000_001 + index),
                  createdAt: toIst(draft.at + 7 * DAY_MS),
                  lines: [
                    { lineItemId: lineId, quantity: draft.refundQty, subtotalPaise: unitPaise * draft.refundQty },
                  ],
                },
              ],
      };
    });
}

export function shopifyProductId(product: number): string {
  return String(8_000_000_101 + product);
}

function skuOf(product: number): string {
  return `DHT-${String(product + 1).padStart(3, "0")}`;
}

function products(): Shopify["products"] {
  return PRODUCTS.map((product, index) => ({
    id: shopifyProductId(index),
    title: product.title,
    handle: product.handle,
    productType: product.type,
    status: "active" as const,
    createdAt: "2025-09-01T10:00:00+05:30",
    imageUrl: `https://cdn.example.invalid/products/${product.handle}.jpg`,
    variants: [
      {
        id: String(8_100_000_101 + index),
        title: "King",
        sku: skuOf(index),
        pricePaise: product.mrp * PAISE,
        compareAtPricePaise: null,
        inventoryItemId: String(8_200_000_101 + index),
        available: product.stock,
      },
    ],
  }));
}

function ctrOn(day: string, curve: CreativeCurve): number {
  if (day < FATIGUE_START) return curve.start;
  const week = Math.min(6, Math.floor((istMs(day) - istMs(FATIGUE_START)) / (7 * DAY_MS)));
  return curve.start + ((curve.end - curve.start) * week) / 6;
}

function adDays(campaigns: readonly CampaignSpec[], rng: Rng): AdDay[] {
  return DEMO_MONTHS.flatMap((month, index) => {
    const days = daysOf(month);
    return campaigns.flatMap((campaign) => {
      const clicks = campaign.ads.map((ad) => scaled(ad.clicks, index));
      const claimed = splitInt(scaled(campaign.claims.orders, index), clicks);
      const value = splitInt(scaled(campaign.claims.rupees, index) * PAISE, claimed);
      return campaign.ads.flatMap((ad, adIndex) => {
        const spread = weights(days.length, rng);
        const spend = splitInt(scaled(ad.spend, index) * PAISE, spread);
        const dayClicks = splitInt(at(clicks, adIndex), spread);
        const purchases = splitInt(at(claimed, adIndex), spread);
        const values = splitInt(at(value, adIndex), purchases);
        return days.map((date, day) => {
          const dayClick = at(dayClicks, day);
          return {
            adId: ad.id,
            date,
            spendPaise: at(spend, day),
            impressions: Math.max(dayClick, Math.round(dayClick / ctrOn(date, ad.ctr))),
            clicks: dayClick,
            purchases: at(purchases, day),
            valuePaise: at(values, day),
          };
        });
      });
    });
  });
}

const DEMO_CARDS = 6;

type PastAd = PastAdSpec & { readonly id: string; readonly creativeId: string };

const PAST_ADS: readonly PastAd[] = META_PAST_ADS.map((ad, index) => ({
  ...ad,
  id: `1200000031${String(index + 1).padStart(2, "0")}`,
  creativeId: `1200000041${String(index + 1).padStart(2, "0")}`,
}));

function pastAdDays(day: { readonly date: string; readonly campaignId: string; readonly rows: readonly AdDay[] }) {
  const { date, campaignId, rows } = day;
  const month = date.slice(0, "2026-01".length);
  const running = PAST_ADS.filter(
    (ad) => ad.campaignId === campaignId && ad.months[0] <= month && month <= ad.months[1],
  );
  const total = (read: (row: AdDay) => number) => rows.reduce((all, row) => all + read(row), 0);
  const evenly = (amount: number) =>
    splitInt(
      amount,
      running.map(() => 1),
    );
  const spend = evenly(total((row) => row.spendPaise));
  const impressions = evenly(total((row) => row.impressions));
  const clicks = evenly(total((row) => row.clicks));
  const purchases = splitInt(
    total((row) => row.purchases),
    running.map((ad) => ad.pull),
  );
  const values = splitInt(
    total((row) => row.valuePaise),
    purchases,
  );
  return running.map((ad, index) => ({
    adId: ad.id,
    date,
    spendPaise: at(spend, index),
    impressions: at(impressions, index),
    clicks: at(clicks, index),
    purchases: at(purchases, index),
    valuePaise: at(values, index),
  }));
}

function withPastAds(rows: readonly AdDay[]): AdDay[] {
  const campaignOf = new Map(META_CAMPAIGNS.flatMap(({ id, ads }) => ads.map((ad) => [ad.id, id] as const)));
  const past = new Map<string, { date: string; campaignId: string; rows: AdDay[] }>();
  for (const row of rows) {
    if (row.date >= PAST_ADS_END) continue;
    const campaignId = campaignOf.get(row.adId) ?? "";
    const key = `${row.date}|${campaignId}`;
    past.set(key, { date: row.date, campaignId, rows: [...(past.get(key)?.rows ?? []), row] });
  }
  return [...[...past.values()].flatMap(pastAdDays), ...rows.filter((row) => row.date >= PAST_ADS_END)];
}

function meta(rng: Rng): Dataset["meta"] {
  const rows = withPastAds(adDays(META_CAMPAIGNS, rng));
  const novemberRows = rows.filter((row) => row.date.startsWith(at(DEMO_MONTHS, NOVEMBER)));
  const novemberReach = splitInt(
    META_REACH_NOVEMBER,
    novemberRows.map((row) => row.impressions),
  );
  const reachOf = new Map(novemberRows.map((row, index) => [row, at(novemberReach, index)]));
  const created = "2025-10-15T10:00:00+05:30";
  const status = (campaign: CampaignSpec): "ACTIVE" | "PAUSED" => (campaign.ended ? "PAUSED" : "ACTIVE");
  const retargeting = META_RETARGETING.campaign;
  return {
    campaigns: [
      ...META_CAMPAIGNS.map((campaign) => ({
        id: campaign.id,
        name: campaign.name,
        objective: campaign.kind,
        status: status(campaign),
        dailyBudgetPaise: Math.round(campaign.ads.reduce((sum, ad) => sum + ad.spend, 0) / 30) * PAISE,
        createdTime: created,
      })),
      {
        id: retargeting.id,
        name: retargeting.name,
        objective: "OUTCOME_SALES",
        status: "ACTIVE" as const,
        dailyBudgetPaise: META_RETARGETING.dailyBudgetPaise,
        createdTime: created,
      },
    ],
    adsets: [
      ...META_CAMPAIGNS.map((campaign) => ({
        id: campaign.groupId,
        campaignId: campaign.id,
        name: `${campaign.name}, broad`,
        status: status(campaign),
        dailyBudgetPaise: null,
        optimizationGoal: "OFFSITE_CONVERSIONS",
      })),
      {
        id: retargeting.groupId,
        campaignId: retargeting.id,
        name: `${retargeting.name}, site visitors`,
        status: "ACTIVE" as const,
        dailyBudgetPaise: null,
        optimizationGoal: "OFFSITE_CONVERSIONS",
      },
    ],
    ads: [
      ...META_CAMPAIGNS.flatMap((campaign) =>
        campaign.ads.map((ad) => ({
          id: ad.id,
          adsetId: campaign.groupId,
          campaignId: campaign.id,
          creativeId: ad.creativeId,
          name: ad.name,
          status: status(campaign),
          createdTime: created,
        })),
      ),
      ...PAST_ADS.map((ad) => ({
        id: ad.id,
        adsetId: META_CAMPAIGNS.find((campaign) => campaign.id === ad.campaignId)?.groupId ?? "",
        campaignId: ad.campaignId,
        creativeId: ad.creativeId,
        name: ad.name,
        status: "PAUSED" as const,
        createdTime: `${ad.months[0]}-01T10:00:00+05:30`,
      })),
      {
        ...META_RETARGETING.ad,
        adsetId: retargeting.groupId,
        campaignId: retargeting.id,
        status: "ACTIVE" as const,
        createdTime: created,
      },
    ],
    creatives: [
      ...META_CAMPAIGNS.flatMap((campaign) => campaign.ads).map((ad) => ({
        ...ad,
        body: `${ad.name}. Free shipping across India.`,
      })),
      ...PAST_ADS,
    ].map(({ creativeId, name, objectType, body }) => ({
      id: creativeId,
      name,
      objectType,
      title: name,
      body,
      cards: objectType === "SHARE" ? DEMO_CARDS : 0,
      thumbnailUrl: `https://cdn.example.invalid/creatives/${creativeId}.jpg`,
    })),
    insights: rows.map((row) => ({
      adId: row.adId,
      date: row.date,
      spendPaise: row.spendPaise,
      impressions: row.impressions,
      reach: reachOf.get(row) ?? Math.round(row.impressions * 0.83),
      clicks: row.clicks,
      purchases: row.purchases,
      purchaseValuePaise: row.valuePaise,
    })),
    customAudiences: [
      {
        id: "120000005001",
        name: "Repeat buyers",
        description: "Shopify repeat buyers, hashed",
        subtype: "CUSTOM",
        approximateCount: 1_380,
      },
      {
        id: "120000005002",
        name: "Checkout started, no order (7 days)",
        description: "Retargeting, hashed",
        subtype: "CUSTOM",
        approximateCount: 412,
      },
    ],
  };
}

function googleAds(rng: Rng): Dataset["googleAds"] {
  const search = at(GOOGLE_CAMPAIGNS, 1);
  return {
    campaigns: GOOGLE_CAMPAIGNS.map((campaign) => ({
      id: campaign.id,
      name: campaign.name,
      status: "ENABLED" as const,
      channelType: GOOGLE_CHANNEL_TYPES.get(campaign.kind) ?? "SEARCH",
      dailyBudgetPaise: Math.round(campaign.ads.reduce((sum, ad) => sum + ad.spend, 0) / 30) * PAISE,
    })),
    ads: GOOGLE_CAMPAIGNS.flatMap((campaign) =>
      campaign.ads.map((ad) => ({
        id: ad.id,
        adGroupId: campaign.groupId,
        campaignId: campaign.id,
        name: ad.name,
        status: "ENABLED" as const,
      })),
    ),
    adDaily: adDays(GOOGLE_CAMPAIGNS, rng).map((row) => ({
      adId: row.adId,
      date: row.date,
      spendPaise: row.spendPaise,
      impressions: row.impressions,
      clicks: row.clicks,
      conversions: row.purchases,
      conversionsValuePaise: row.valuePaise,
    })),
    campaignDaily: GOOGLE_CAMPAIGNS.flatMap((campaign) =>
      allDays.map((date) => ({
        campaignId: campaign.id,
        date,
        budgetLostImpressionShare:
          campaign.lostBudgetShare === 0 ? 0 : round2(campaign.lostBudgetShare + rng.between(-0.04, 0.04)),
      })),
    ),
    searchTerms: daysOf(at(DEMO_MONTHS, NOVEMBER)).flatMap((date) =>
      SEARCH_TERMS.map((searchTerm) => {
        const clicks = 1 + rng.int(5);
        return {
          campaignId: search.id,
          adGroupId: search.groupId,
          date,
          searchTerm,
          status: "NONE" as const,
          impressions: 20 + rng.int(40),
          clicks,
          spendPaise: clicks * (300 + rng.int(200)),
          conversions: 0,
        };
      }),
    ),
  };
}

function sourceMedium(order: Shopify["orders"][number]): readonly [string, string] {
  const params = new URLSearchParams(order.landingSite?.split("?")[1] ?? "");
  const source = params.get("utm_source");
  if (source !== null) return [source, params.get("utm_medium") ?? "(not set)"];
  if (order.referringSite === null) return ["(direct)", "(none)"];
  const host = new URL(order.referringSite).hostname.replace(/^www\./, "");
  return host === "google.com" ? ["google", "organic"] : [host, "referral"];
}

function ga4(shopifyOrders: Shopify["orders"], rng: Rng): Dataset["ga4"] {
  const groups = new Map<string, { date: string; source: string; medium: string; page: string; purchases: number }>();
  for (const order of shopifyOrders) {
    if (order.financialStatus === "voided") continue;
    const [source, medium] = sourceMedium(order);
    const page = order.landingSite?.split("?")[0] ?? "/";
    const date = order.createdAt.slice(0, 10);
    const key = `${date}|${source}|${medium}|${page}`;
    const group = groups.get(key) ?? { date, source, medium, page, purchases: 0 };
    groups.set(key, { ...group, purchases: group.purchases + 1 });
  }
  return {
    daily: [...groups.values()].map((group) => ({
      date: group.date,
      sessionSource: group.source,
      sessionMedium: group.medium,
      landingPage: group.page,
      sessions: group.purchases * (20 + rng.int(20)),
      ecommercePurchases: group.purchases,
    })),
  };
}

function citeladder(): Dataset["citeladder"] {
  const last = CITELADDER_WEEKS.length - 1;
  return {
    runs: CITELADDER_WEEKS.map((week, index) => {
      const rates = TOPICS.map((topic) => ({ ...topic, now: Math.max(0, round2(topic.rate - 0.05 * (last - index))) }));
      return {
        runId: `run_${week.replaceAll("-", "_")}`,
        week,
        topics: rates.map((topic) => ({
          topic: topic.topic,
          mentionRate: topic.now,
          ownedCitationRate: round2(topic.now * 0.6),
          topCompetitor: topic.competitor,
          competitorRate: round2(Math.min(1, topic.now + 0.35)),
        })),
        sources: rates
          .filter((topic) => topic.now > 0)
          .map((topic) => ({
            topic: topic.topic,
            url: `https://shop.example.invalid/collections/${topic.topic.replaceAll(" ", "-")}`,
            domain: "shop.example.invalid",
            owned: true,
            citations: Math.round(topic.now * 10),
          })),
        objections: [
          {
            objection: "Does the colour fade after washing?",
            pages: 4,
            exampleUrls: ["https://forum.example.invalid/t/1"],
          },
          {
            objection: "Is the knit warm enough for winter?",
            pages: 3,
            exampleUrls: ["https://forum.example.invalid/t/2"],
          },
          {
            objection: "Will a king set fit a queen bed?",
            pages: 2,
            exampleUrls: ["https://forum.example.invalid/t/3"],
          },
        ],
      };
    }),
  };
}

function adCampaigns(platform: "meta" | "google", campaigns: readonly CampaignSpec[]): DemoCampaign[] {
  return campaigns.map((campaign) => ({
    platform,
    campaignId: campaign.id,
    name: campaign.name,
    status: campaign.ended ? "ended" : "live",
    utmCampaign: campaign.utmCampaign,
    couponCode: null,
    audience: null,
    scheduledAt: null,
  }));
}

export function generateDemo(seed: number = DEMO_SEED): DemoData {
  const rng = createRng(seed);
  const people = customers(rng);
  const base = DEMO_MONTHS.flatMap((_, month) => monthDrafts(month, rng));
  const shopifyOrders = orders([...base, ...cancelledDrafts(rng), ...returnDrafts(base)], people, rng);
  const dataset = parseDataset({
    currency: "INR",
    timeZone: "Asia/Kolkata",
    accounts: ACCOUNTS,
    shopify: { locationId: "7100000001", products: products(), customers: people, orders: shopifyOrders },
    googleAds: googleAds(rng),
    meta: meta(rng),
    whatsapp: {
      templates: [
        {
          id: "400000000001",
          name: "abandoned_checkout_reminder",
          language: "en",
          category: "MARKETING",
          status: "APPROVED",
          bodyText: "Hi {{1}}, your cart is waiting. Use COMEBACK10 at checkout: {{2}}",
        },
        {
          id: "400000000002",
          name: "winter_throws_repeat_buyers",
          language: "en",
          category: "MARKETING",
          status: "APPROVED",
          bodyText: "Hi {{1}}, winter throws are back in stock: {{2}}",
        },
        {
          id: "400000000003",
          name: "baby_gift_sets_launch",
          language: "en",
          category: "MARKETING",
          status: "PENDING",
          bodyText: "New baby gift sets are here: {{1}}",
        },
      ],
    },
    ga4: ga4(shopifyOrders, rng),
    citeladder: citeladder(),
  });
  return {
    dataset,
    campaigns: [
      ...adCampaigns("meta", META_CAMPAIGNS),
      ...adCampaigns("google", GOOGLE_CAMPAIGNS),
      ...ENGINE_CAMPAIGNS,
    ],
    costSheet: PRODUCTS.map((product, index) => ({ sku: skuOf(index), costPaise: Math.round(product.cost * PAISE) })),
    segments: SEGMENTS,
    messaging: messagingDays(),
    socialPosts: socialPosts(),
    flows: flowRecords(),
  };
}

function flowRecords(): DemoFlowRecord[] {
  const days = daysOf(at(DEMO_MONTHS, NOVEMBER));
  const even = days.map(() => 1);
  return FLOWS.flatMap((flow): DemoFlowRecord[] => [
    {
      kind: "flow",
      workflowId: flow.workflowId,
      flowRef: flow.flowRef,
      name: flow.name,
      active: true,
      template: flow.template,
      params: flow.params,
      webhookPath: null,
    },
    ...flow.november.flatMap((step) => {
      const entered = splitInt(step.entered, even);
      const completed = splitInt(step.completed, even);
      return days.map((date, day) => ({
        kind: "step_day" as const,
        flowRef: flow.flowRef,
        stepRef: step.stepRef,
        date,
        entered: at(entered, day),
        completed: at(completed, day),
      }));
    }),
  ]);
}

function messagingDays(): DemoMessagingDay[] {
  return DEMO_MONTHS.flatMap((month, index) => {
    const days = daysOf(month);
    const even = days.map(() => 1);
    return NOVEMBER_MESSAGING.flatMap((spec) => {
      const split = (value: number) => splitInt(scaled(value, index), even);
      const sent = split(spec.sent);
      const delivered = split(spec.delivered);
      const opened = split(spec.opened);
      const clicked = split(spec.clicked);
      const orders = split(spec.orders);
      const revenue = split(spec.rupees);
      const cost = split(spec.costRupees);
      return days.map((date, day) => ({
        channel: spec.channel,
        campaignRef: spec.campaignRef,
        date,
        sent: at(sent, day),
        delivered: at(delivered, day),
        opened: at(opened, day),
        clicked: at(clicked, day),
        orders: at(orders, day),
        revenuePaise: at(revenue, day) * PAISE,
        costPaise: at(cost, day) * PAISE,
      }));
    });
  });
}

function socialPosts(): DemoSocialPost[] {
  const upcoming = UPCOMING_SOCIAL_POSTS.map((post) => ({
    ...post,
    channel: "instagram" as const,
    campaignRef: null,
    publishedAt: null,
    reach: null,
    clicks: null,
  }));
  const published = DEMO_MONTHS.flatMap((month, index) => {
    const days = daysOf(month).filter((day) => SOCIAL_POST_WEEKDAYS.includes(new Date(`${day}T00:00:00Z`).getUTCDay()));
    const shape = days.map((_, day) => 3 + (day % 4));
    const reach = splitInt(scaled(SOCIAL_NOVEMBER.reach, index), shape);
    const clicks = splitInt(scaled(SOCIAL_NOVEMBER.clicks, index), shape);
    return days.map((day, post) => {
      const published = toIst(istMs(day, SOCIAL_POST_MINUTES));
      return {
        postId: `ig_${day.replaceAll("-", "")}`,
        channel: "instagram" as const,
        ...SOCIAL_REELS,
        scheduledAt: published,
        publishedAt: published,
        reach: at(reach, post),
        clicks: at(clicks, post),
      };
    });
  });
  return [...published, ...upcoming];
}

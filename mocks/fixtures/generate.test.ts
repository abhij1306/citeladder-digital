import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { ShopifyOrder } from "../server/src/dataset.ts";
import { generateDemo, type DemoData } from "./generate.ts";

const demo = generateDemo();
const { dataset } = demo;
const PAID_MEDIUMS = new Set(["cpc", "paid_social"]);
const AD_PLATFORMS = new Set(["meta", "google"]);

function inMonth(instant: string, month: string): boolean {
  return instant.startsWith(month);
}

function inNovember(instant: string): boolean {
  return inMonth(instant, "2026-11");
}

function counted(order: ShopifyOrder): boolean {
  return order.cancelledAt === null && order.financialStatus !== "refunded" && order.financialStatus !== "voided";
}

function totalPaise(order: ShopifyOrder): number {
  const lines = order.lines.reduce((sum, line) => sum + line.pricePaise * line.quantity, 0);
  return lines - order.discountCodes.reduce((sum, code) => sum + code.amountPaise, 0);
}

function params(order: ShopifyOrder): URLSearchParams {
  return new URLSearchParams(order.landingSite?.split("?")[1] ?? "");
}

function matchOf(data: DemoData, order: ShopifyOrder) {
  const byCoupon = order.discountCodes
    .map((code) => data.campaigns.find((campaign) => campaign.couponCode === code.code))
    .find((campaign) => campaign !== undefined);
  if (byCoupon !== undefined) return byCoupon;
  const utm = params(order).get("utm_campaign")?.toLowerCase();
  return data.campaigns.find((campaign) => utm !== undefined && campaign.utmCampaign === utm);
}

function monthTotals(month: string) {
  const orders = dataset.shopify.orders.filter((order) => inMonth(order.createdAt, month) && counted(order));
  const matched = orders.flatMap((order) => {
    const campaign = matchOf(demo, order);
    return campaign === undefined ? [] : [{ order, platform: campaign.platform }];
  });
  const byPlatform = (platform: string) => {
    const rows = matched.filter((row) => row.platform === platform);
    return { orders: rows.length, paise: rows.reduce((sum, row) => sum + totalPaise(row.order), 0) };
  };
  const paidLanded = orders.filter((order) => {
    const platform = matchOf(demo, order)?.platform;
    return (
      (platform !== undefined && AD_PLATFORMS.has(platform)) || PAID_MEDIUMS.has(params(order).get("utm_medium") ?? "")
    );
  }).length;
  return {
    orders: orders.length,
    revenuePaise: orders.reduce((sum, order) => sum + totalPaise(order), 0),
    matchedOrders: matched.length,
    matchedPaise: matched.reduce((sum, row) => sum + totalPaise(row.order), 0),
    byPlatform,
    paidLanded,
  };
}

function sum<T>(rows: readonly T[], pick: (row: T) => number): number {
  return rows.reduce((total, row) => total + pick(row), 0);
}

const metaNovember = dataset.meta.insights.filter((row) => inNovember(row.date));
const googleNovember = dataset.googleAds.adDaily.filter((row) => inNovember(row.date));

describe("demo_home_textiles generator", () => {
  it("lists the demo flows with the Flow mockup's November step counts", () => {
    const steps = demo.flows.flatMap((record) =>
      record.kind === "step_day" && record.flowRef === "abandoned_checkout:checkout_no_order_7d" ? [record] : [],
    );
    const total = (stepRef: string) =>
      steps
        .filter((step) => step.stepRef === stepRef)
        .reduce((sum, step) => ({ entered: sum.entered + step.entered, completed: sum.completed + step.completed }), {
          entered: 0,
          completed: 0,
        });
    expect(demo.flows.filter((record) => record.kind === "flow").map((flow) => flow.name)).toEqual([
      "Abandoned checkout",
      "Welcome series",
    ]);
    expect(total("Checkout started").entered).toBe(412);
    expect(total("WhatsApp reminder").completed).toBe(388);
    expect(total("Still abandoned after reminder?")).toEqual({ entered: 388, completed: 347 });
    expect(steps.every((step) => inNovember(step.date) && step.completed <= step.entered)).toBe(true);
  });

  it("is deterministic and matches the committed snapshot", () => {
    const again = generateDemo();
    const digest = (data: DemoData) => createHash("sha256").update(JSON.stringify(data)).digest("hex");
    expect(digest(again)).toBe(digest(demo));
    expect({
      sha256: digest(demo),
      orders: dataset.shopify.orders.length,
      customers: dataset.shopify.customers.length,
      metaInsights: dataset.meta.insights.length,
      googleAdDaily: dataset.googleAds.adDaily.length,
      ga4Rows: dataset.ga4.daily.length,
      firstOrder: dataset.shopify.orders[0]?.createdAt,
      lastOrder: dataset.shopify.orders.at(-1)?.createdAt,
    }).toMatchSnapshot();
  });

  it("keeps the demo Actions' Meta targets live", () => {
    const campaign = dataset.meta.campaigns.find((entry) => entry.id === "120000001003");
    expect(campaign?.status).toBe("ACTIVE");
    const reels = dataset.meta.ads.filter((ad) => ad.creativeId === "120000004004");
    expect(reels.map((ad) => ad.status)).toEqual(["PAUSED", "ACTIVE"]);
    expect(dataset.meta.insights.some((row) => row.adId === "120000003007")).toBe(false);
  });

  it("hits the November 2026 Shopify targets", () => {
    const november = monthTotals("2026-11");
    expect(november.orders).toBe(402);
    expect(november.revenuePaise).toBe(96_000_000);
    expect(november.matchedOrders).toBe(214);
    expect(november.matchedPaise).toBe(47_800_000);
    expect(november.byPlatform("meta")).toEqual({ orders: 96, paise: 21_000_000 });
    expect(november.byPlatform("google")).toEqual({ orders: 61, paise: 14_000_000 });
    expect(november.byPlatform("whatsapp")).toEqual({ orders: 31, paise: 7_100_000 });
    expect(november.byPlatform("email")).toEqual({ orders: 22, paise: 4_800_000 });
    expect(november.byPlatform("social")).toEqual({ orders: 4, paise: 900_000 });
  });

  it("hits the November platform claims and the over-claimed estimate", () => {
    const november = monthTotals("2026-11");
    const metaClaims = sum(metaNovember, (row) => row.purchases);
    const googleClaims = sum(googleNovember, (row) => row.conversions);
    expect([metaClaims, sum(metaNovember, (row) => row.purchaseValuePaise)]).toEqual([168, 29_000_000]);
    expect([googleClaims, sum(googleNovember, (row) => row.conversionsValuePaise)]).toEqual([82, 20_000_000]);
    expect(november.paidLanded).toBe(212);
    expect(Math.max(0, metaClaims + googleClaims - november.paidLanded)).toBe(38);
  });

  it("hits November spend, clicks and reach and grows matched revenue 18% on October", () => {
    expect(sum(metaNovember, (row) => row.spendPaise)).toBe(7_800_000);
    expect(sum(googleNovember, (row) => row.spendPaise)).toBe(4_200_000);
    expect(sum(metaNovember, (row) => row.clicks)).toBe(6_200);
    expect(sum(googleNovember, (row) => row.clicks)).toBe(3_100);
    expect(sum(metaNovember, (row) => row.reach)).toBe(410_000);
    expect(dataset.meta.insights.every((row) => row.reach <= row.impressions)).toBe(true);
    const growth = monthTotals("2026-11").matchedPaise / monthTotals("2026-10").matchedPaise - 1;
    expect(Math.round(growth * 100)).toBe(18);
  });

  it("has the November WhatsApp and email engine stats", () => {
    const november = demo.messaging.filter((row) => inNovember(row.date));
    const totals = (channel: string) => {
      const rows = november.filter((row) => row.channel === channel);
      return {
        sent: sum(rows, (row) => row.sent),
        clicked: sum(rows, (row) => row.clicked),
        orders: sum(rows, (row) => row.orders),
        revenuePaise: sum(rows, (row) => row.revenuePaise),
        costPaise: sum(rows, (row) => row.costPaise),
      };
    };
    expect(totals("whatsapp")).toEqual({
      sent: 5_200,
      clicked: 1_900,
      orders: 31,
      revenuePaise: 7_100_000,
      costPaise: 640_000,
    });
    expect(totals("email")).toEqual({
      sent: 18_400,
      clicked: 1_050,
      orders: 24,
      revenuePaise: 5_200_000,
      costPaise: 0,
    });
    expect(new Set(demo.messaging.map((row) => row.date.slice(0, 7))).size).toBe(13);
  });

  it("covers 13 months of orders and ad history", () => {
    const months = new Set(dataset.shopify.orders.map((order) => order.createdAt.slice(0, 7)));
    expect([...months].toSorted()).toHaveLength(13);
    expect(new Set(dataset.meta.insights.map((row) => row.date.slice(0, 7))).size).toBe(13);
  });

  it("counts every order that was not voided as a GA4 purchase, refunded ones included", () => {
    const purchased = dataset.shopify.orders.filter((order) => order.financialStatus !== "voided");
    expect(purchased.some((order) => order.financialStatus === "refunded")).toBe(true);
    expect(sum(dataset.ga4.daily, (row) => row.ecommercePurchases)).toBe(purchased.length);
  });

  it("has the contact and consent counts", () => {
    const people = dataset.shopify.customers;
    expect(people).toHaveLength(18_420);
    expect(people.filter((person) => person.emailConsent === "subscribed")).toHaveLength(12_900);
    expect(people.filter((person) => person.smsConsent === "subscribed")).toHaveLength(6_100);
    expect(
      people.filter(
        (person) =>
          inNovember(person.createdAt) && (person.emailConsent === "subscribed" || person.smsConsent === "subscribed"),
      ),
    ).toHaveLength(1_240);
    expect(people.every((person) => /^Customer$/.test(person.firstName) && /^\d{5}$/.test(person.lastName))).toBe(true);
    const neverAsked = (person: (typeof people)[number]) =>
      person.emailConsent === "not_subscribed" && person.smsConsent === "not_subscribed";
    expect(people.every((person) => (person.consentUpdatedAt === null) === neverAsked(person))).toBe(true);
  });

  it("has the nine products with MRPs, ZOLA at 3 in stock and the Products return rates", () => {
    const products = dataset.shopify.products;
    expect(products.map((product) => product.variants[0]?.pricePaise)).toEqual(
      [12_999, 12_999, 12_999, 2_499, 1_999, 11_999, 1_799, 10_999, 12_999].map((rupees) => rupees * 100),
    );
    const zola = products.find((product) => product.title.startsWith("ZOLA"));
    expect(zola?.variants[0]?.available).toBe(3);
    const window = dataset.shopify.orders.filter(
      (order) => order.createdAt >= "2026-09-02" && order.createdAt < "2026-12-01" && order.cancelledAt === null,
    );
    const returnPercent = (productId: string) => {
      const lines = window.flatMap((order) =>
        order.lines
          .filter((line) => line.productId === productId)
          .map((line) => ({
            sold: line.quantity,
            returned: sum(
              order.refunds.flatMap((refund) => refund.lines.filter((entry) => entry.lineItemId === line.id)),
              (entry) => entry.quantity,
            ),
          })),
      );
      return Math.round((sum(lines, (line) => line.returned) / sum(lines, (line) => line.sold)) * 100);
    };
    expect(products.map((product) => returnPercent(product.id))).toEqual([4, 3, 5, 2, 3, 6, 7, 12, 18]);
    expect(demo.costSheet).toHaveLength(9);
  });

  it("publishes Instagram posts three times a week with 62K reach and 840 clicks in November", () => {
    const november = demo.socialPosts.flatMap((post) =>
      post.publishedAt !== null && inNovember(post.publishedAt)
        ? [{ reach: post.reach ?? NaN, clicks: post.clicks ?? NaN }]
        : [],
    );
    expect(november).toHaveLength(13);
    expect(sum(november, (post) => post.reach)).toBe(62_000);
    expect(sum(november, (post) => post.clicks)).toBe(840);
  });

  it("has the six creatives with the fatigue curve on Gifting reel v2", () => {
    const names = [
      ...dataset.meta.creatives.map((creative) => creative.name),
      ...dataset.googleAds.ads.map((ad) => ad.name),
      ...dataset.whatsapp.templates.map((template) => template.name),
      ...demo.campaigns.map((campaign) => campaign.name),
    ];
    for (const name of [
      "Gifting reel v2",
      "AC blanket, sleep in the cold",
      "Bed cover flat lay, 6 colours",
      "Newborn gift box unboxing",
      "winter_throws_repeat_buyers",
      "Baby gift sets launch",
    ])
      expect(names).toContain(name);
    const reel = dataset.meta.ads.find((ad) => ad.name === "Gifting reel v2")?.id;
    const ctr = (from: string, to: string) => {
      const rows = dataset.meta.insights.filter((row) => row.adId === reel && row.date >= from && row.date <= to);
      return sum(rows, (row) => row.clicks) / sum(rows, (row) => row.impressions);
    };
    expect(ctr("2026-10-13", "2026-10-19")).toBeCloseTo(0.022, 3);
    expect(ctr("2026-11-24", "2026-11-30")).toBeCloseTo(0.013, 3);
  });

  it("has nine CiteLadder topics at the latest run's rates", () => {
    const latest = dataset.citeladder.runs.at(-1);
    expect(latest?.topics).toHaveLength(9);
    expect(Object.fromEntries((latest?.topics ?? []).map((topic) => [topic.topic, topic.mentionRate]))).toMatchObject({
      "bed cover sets": 0.5,
      "cushion covers": 0.25,
      "baby gift sets": 0.25,
      blankets: 0.1,
      bedsheets: 0,
    });
  });
});

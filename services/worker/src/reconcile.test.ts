import { formatCompact, formatInr, formatInrCompact, LIMITS } from "@citeladder/core";
import { cleanSchemaName } from "@citeladder/db";
import { testDatabaseUrl } from "@citeladder/db/testing";
import { generateMarketplaceDemo, MARKETPLACE_SCENARIOS } from "@citeladder/mocks-server/marketplaces";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { seedDemoMarketplaces } from "./demo/marketplaces.ts";
import { createDemoClient, runInline, type DemoClient } from "./test-support.ts";

const adminUrl = testDatabaseUrl();
const NOVEMBER = { from: "2026-11-01", to: "2026-12-01" } as const;
const OCTOBER = { from: "2026-10-01", to: "2026-11-01" } as const;
const TZ = "Asia/Kolkata";
const LAKH_PAISE = 10_000_000;
const DASH = "—";

const int = z.coerce.number().int();
const nullableInt = int.nullable();
const nullableFloat = z.coerce.number().nullable();

const homeSchema = z.object({
  orders: int,
  matched_orders: int,
  matched_revenue_paise: int,
  spend_paise: nullableInt,
  return_on_spend: nullableFloat,
  new_contacts: int,
});
const channelSchema = z.object({
  channel: z.string(),
  spend_paise: nullableInt,
  reach: nullableInt,
  sent: nullableInt,
  clicks: nullableInt,
  orders: int,
  revenue_paise: int,
  claimed_orders: nullableFloat,
  claimed_revenue_paise: nullableInt,
});
const truthSchema = z.object({
  shopify_orders: int,
  shopify_revenue_paise: int,
  matched_orders: int,
  matched_revenue_paise: int,
  claimed_revenue_paise: nullableInt,
  paid_landed_orders: int,
  over_claimed_orders: nullableInt,
  unmatched_by_source: z.record(z.string(), z.object({ orders: int, revenue_paise: int })),
});
const productSchema = z.object({
  title: z.string(),
  mrp_paise: int,
  stock: nullableInt,
  ad_spend_paise: nullableInt,
  margin_paise: nullableInt,
  return_rate: nullableFloat,
});

const channelKpiSchema = z.object({
  channel: z.string(),
  orders: int,
  revenue_paise: int,
  fees_paise: nullableInt,
  ad_spend_paise: nullableInt,
});
const mixSchema = z.object({
  channel: z.string(),
  orders: int,
  revenue_paise: int,
  revenue_share: z.coerce.number(),
  margin_paise: nullableInt,
  out_of_stock_listings: nullableInt,
});
const channelMarginSchema = z.object({
  channel: z.string(),
  product_id: z.string(),
  units: int,
  revenue_paise: int,
  ad_spend_paise: nullableInt,
  margin_paise: nullableInt,
});

type Channel = z.infer<typeof channelSchema>;

const count = new Intl.NumberFormat("en-IN");

function times(value: number | null): string {
  return value === null ? DASH : `${value.toFixed(1)}×`;
}

function money(paise: number): string {
  return Math.abs(paise) >= LAKH_PAISE ? formatInrCompact(paise) : formatInr(paise);
}

function reachOrSent(row: Channel): string {
  if (row.reach !== null) return `${formatCompact(row.reach)} reach`;
  return row.sent === null ? DASH : `${count.format(row.sent)} sent`;
}

function channelRow(row: Channel) {
  return {
    channel: row.channel,
    spend: row.spend_paise === null ? DASH : formatInr(row.spend_paise),
    reachOrSent: reachOrSent(row),
    clicks: row.clicks === null ? DASH : count.format(row.clicks),
    orders: row.orders,
    revenue: money(row.revenue_paise),
    return: row.spend_paise === null || row.spend_paise === 0 ? DASH : times(row.revenue_paise / row.spend_paise),
  };
}

function claimBar(row: Channel): string {
  const claimed = row.claimed_revenue_paise === null ? DASH : formatInrCompact(row.claimed_revenue_paise);
  return `${claimed} → ${formatInrCompact(row.revenue_paise)}`;
}

describe.skipIf(adminUrl === undefined)("demo numbers reconcile with the demo targets (Nov 2026)", () => {
  let demo: DemoClient;

  async function view<T>(name: string, period: { from: string; to: string }, schema: z.ZodType<T>): Promise<T[]> {
    const fn = sql.raw(`"${cleanSchemaName(demo.clientId)}"."${name}"`);
    const rows = await demo.database.db.execute(
      sql`select * from ${fn}(${period.from}::date, ${period.to}::date, ${TZ})`,
    );
    return rows.map((row) => schema.parse(row));
  }

  beforeAll(async () => {
    demo = await createDemoClient(adminUrl ?? "");
    await runInline(demo, { names: ["pull_engines", "ingest_shopify", "ingest_ads"] });
    await seedDemoMarketplaces(demo.database.db, { clientId: demo.clientId, data: generateMarketplaceDemo() });
    await runInline(demo, { names: ["ingest_shopify"] });
  }, 240_000);

  afterAll(async () => {
    await demo.database.close();
  });

  it("Home: KPI cards", async () => {
    const [november] = await view("v_home_kpis", NOVEMBER, homeSchema);
    const [october] = await view("v_home_kpis", OCTOBER, homeSchema);
    const now = homeSchema.parse(november);
    const before = homeSchema.parse(october);
    expect({
      attributed: formatInrCompact(now.matched_revenue_paise),
      orders: `${now.matched_orders} orders · ↑ ${Math.round((now.matched_revenue_paise / before.matched_revenue_paise - 1) * 100)}% vs Oct`,
      spend: formatInrCompact(now.spend_paise ?? Number.NaN),
      returnOnSpend: times(now.return_on_spend),
      newContacts: count.format(now.new_contacts),
    }).toEqual({
      attributed: "₹4.8L",
      orders: "214 orders · ↑ 18% vs Oct",
      spend: "₹1.26L",
      returnOnSpend: "3.8×",
      newContacts: "1,240",
    });
  });

  it("Home: by channel", async () => {
    const rows = await view("v_channel_summary", NOVEMBER, channelSchema);
    expect(rows.map(channelRow)).toEqual([
      {
        channel: "meta_ads",
        spend: "₹78,000",
        reachOrSent: "4.1L reach",
        clicks: "6,200",
        orders: 96,
        revenue: "₹2.1L",
        return: "2.7×",
      },
      {
        channel: "google_ads",
        spend: "₹42,000",
        reachOrSent: DASH,
        clicks: "3,100",
        orders: 61,
        revenue: "₹1.4L",
        return: "3.3×",
      },
      {
        channel: "whatsapp",
        spend: "₹6,400",
        reachOrSent: "5,200 sent",
        clicks: "1,900",
        orders: 31,
        revenue: "₹71,000",
        return: "11.1×",
      },
      {
        channel: "email",
        spend: DASH,
        reachOrSent: "18,400 sent",
        clicks: "1,050",
        orders: 22,
        revenue: "₹48,000",
        return: DASH,
      },
      {
        channel: "social",
        spend: DASH,
        reachOrSent: "62K reach",
        clicks: "840",
        orders: 4,
        revenue: "₹9,000",
        return: DASH,
      },
    ]);
  });

  it("Revenue truth: cards, summary, claims by channel and orders with no campaign", async () => {
    const [truth] = await view("v_revenue_truth", NOVEMBER, truthSchema);
    const summary = truthSchema.parse(truth);
    const unmatched = Object.values(summary.unmatched_by_source);
    const bySource = (source: string) => {
      const row = summary.unmatched_by_source[source];
      return row === undefined ? "missing" : `${row.orders} · ${formatInrCompact(row.revenue_paise)}`;
    };
    expect({
      shopify: [formatInrCompact(summary.shopify_revenue_paise), `${summary.shopify_orders} orders`],
      matched: [formatInrCompact(summary.matched_revenue_paise), `${summary.matched_orders} orders`],
      claimed: formatInrCompact(summary.claimed_revenue_paise ?? Number.NaN),
      overClaimed: `${summary.over_claimed_orders} orders`,
      paidLanded: summary.paid_landed_orders,
      noCampaign: `${unmatched.reduce((sum, row) => sum + row.orders, 0)} orders · ${formatInrCompact(unmatched.reduce((sum, row) => sum + row.revenue_paise, 0))}`,
      unmatched: ["direct", "organic", "referral", "ai_assistant"].map(bySource),
    }).toEqual({
      shopify: ["₹9.6L", "402 orders"],
      matched: ["₹4.8L", "214 orders"],
      claimed: "₹6.1L",
      overClaimed: "38 orders",
      paidLanded: 212,
      noCampaign: "188 orders · ₹4.8L",
      unmatched: ["96 · ₹2.3L", "52 · ₹1.3L", "31 · ₹96K", "9 · ₹24K"],
    });

    const channels = await view("v_channel_summary", NOVEMBER, channelSchema);
    const paid = channels.filter((row) => row.channel === "meta_ads" || row.channel === "google_ads");
    expect({
      paidClaimed: formatInrCompact(paid.reduce((sum, row) => sum + (row.claimed_revenue_paise ?? Number.NaN), 0)),
      paidMatched: formatInrCompact(paid.reduce((sum, row) => sum + row.revenue_paise, 0)),
      bars: channels.map(claimBar),
      orders: channels.map((row) => [row.channel, row.claimed_orders, row.orders]),
    }).toEqual({
      paidClaimed: "₹4.9L",
      paidMatched: "₹3.5L",
      bars: ["₹2.9L → ₹2.1L", "₹2.0L → ₹1.4L", "₹71K → ₹71K", "₹52K → ₹48K", "— → ₹9K"],
      orders: [
        ["meta_ads", 168, 96],
        ["google_ads", 82, 61],
        ["whatsapp", 31, 31],
        ["email", 24, 22],
        ["social", null, 4],
      ],
    });
  });

  it("Products: MRP, margin after ads, stock and returns for the nine products, and the summary counts", async () => {
    const rows = await view("v_product_margin", NOVEMBER, productSchema);
    const byTitle = new Map(rows.map((row) => [row.title, row]));
    const expected: readonly (readonly [string, string, string, number, string])[] = [
      ["Zig Zag Wreath Green knitted king bed cover set (6 pcs)", "₹12,999", "₹58,000", 42, "4%"],
      ["Waseme Nutmeg and Rosy Brown king bed cover set (6 pcs)", "₹12,999", "₹49,000", 35, "3%"],
      ["Zig Zag Kelp Brown knitted king bed cover set (6 pcs)", "₹12,999", "₹33,000", 28, "5%"],
      ["Baby blanket and soft toy gift set", "₹2,499", "₹41,000", 210, "2%"],
      ["Cushion cover set of 5", "₹1,999", "₹38,000", 160, "3%"],
      ["Cecilia Ivory embroidered king bed cover set (4 pcs)", "₹11,999", "₹14,000", 19, "6%"],
      ["Knitted cotton AC blanket, double", "₹1,799", "₹6,000", 340, "7%"],
      ["Pathway Monument Grey king bed cover set (3 pcs)", "₹10,999", "−₹4,000", 24, "12%"],
      ["ZOLA Natural Melange knitted king bed cover set (6 pcs)", "₹12,999", "−₹6,200", 3, "18%"],
    ];
    expect(rows).toHaveLength(expected.length);
    expect(
      expected.map(([title]) => {
        const row = byTitle.get(title);
        if (row === undefined) return [title, "missing"];
        return [
          title,
          formatInr(row.mrp_paise),
          row.margin_paise === null ? DASH : formatInr(row.margin_paise),
          row.stock,
          row.return_rate === null ? DASH : `${Math.round(row.return_rate * 100)}%`,
        ];
      }),
    ).toEqual(expected);
    const losing = rows.filter((row) => row.margin_paise !== null && row.margin_paise < 0);
    const lowStockWithAds = rows.filter(
      (row) => row.stock !== null && row.stock < 10 && row.ad_spend_paise !== null && row.ad_spend_paise > 0,
    );
    const top = ["Zig Zag Wreath Green", "Waseme Nutmeg"].map((prefix) =>
      rows.find((row) => row.title.startsWith(prefix)),
    );
    expect({
      lossMaking: losing.length,
      lowStockWithAds: lowStockWithAds.map((row) => row.title),
      topTwoMargin: formatInrCompact(top.reduce((sum, row) => sum + (row?.margin_paise ?? Number.NaN), 0)),
    }).toEqual({
      lossMaking: 2,
      lowStockWithAds: ["ZOLA Natural Melange knitted king bed cover set (6 pcs)"],
      topTwoMargin: "₹1.07L",
    });
  });

  it("Marketplaces: the Shopify split equals today's totals and the channel mix is half marketplaces", async () => {
    const [home] = await view(
      "v_home_kpis",
      NOVEMBER,
      z.object({ orders: int, revenue_paise: int, ad_spend_paise: int }),
    );
    const kpis = await view("v_home_kpis_by_channel", NOVEMBER, channelKpiSchema);
    expect(kpis.find((row) => row.channel === "shopify")).toEqual({
      channel: "shopify",
      orders: home?.orders,
      revenue_paise: home?.revenue_paise,
      fees_paise: null,
      ad_spend_paise: home?.ad_spend_paise,
    });
    const mix = await view("v_channel_mix", NOVEMBER, mixSchema);
    expect(mix.map((row) => [row.channel, row.orders, formatInrCompact(row.revenue_paise)])).toEqual([
      ["shopify", 402, "₹9.6L"],
      ["amazon", 187, "₹6.7L"],
      ["flipkart", 92, "₹1.89L"],
      ["blinkit", 26, "₹49K"],
      ["zepto", 13, "₹28K"],
      ["instamart", 10, "₹19K"],
    ]);
    const share = (channels: readonly string[]) =>
      Math.round(
        mix.filter((row) => channels.includes(row.channel)).reduce((sum, row) => sum + row.revenue_share, 0) * 100,
      );
    expect({
      shopify: share(["shopify"]),
      amazon: share(["amazon"]),
      flipkart: share(["flipkart"]),
      quickCommerce: share(["blinkit", "zepto", "instamart"]),
      flipkartStockOuts: mix.find((row) => row.channel === "flipkart")?.out_of_stock_listings,
    }).toEqual({ shopify: 50, amazon: 35, flipkart: 10, quickCommerce: 5, flipkartStockOuts: 1 });
  });

  it("Marketplaces: the planted loss, low stock with ads, price gap and wasted search terms", async () => {
    const margins = await view("v_product_margin_by_channel", NOVEMBER, channelMarginSchema);
    const shopifyMargins = await view(
      "v_product_margin",
      NOVEMBER,
      z.object({ product_id: z.string(), margin_paise: nullableInt }),
    );
    expect(margins.filter((row) => row.channel === "shopify").map((row) => [row.product_id, row.margin_paise])).toEqual(
      shopifyMargins.map((row) => [row.product_id, row.margin_paise]),
    );
    const { lossOnAmazon, lowStockWithAds, priceGap, wastedSearchTerms } = MARKETPLACE_SCENARIOS;
    const marginOf = (channel: string) =>
      margins.find((row) => row.channel === channel && row.product_id === lossOnAmazon.productId)?.margin_paise;
    expect(marginOf("shopify")).toBeGreaterThan(0);
    expect(marginOf("amazon")).toBeLessThan(0);
    expect(
      margins.filter((row) => row.channel !== "shopify" && (row.margin_paise ?? 0) < 0).map((row) => row.product_id),
    ).toEqual([lossOnAmazon.productId]);

    const schemaName = sql.raw(`"${cleanSchemaName(demo.clientId)}"`);
    const cover = await demo.database.db.execute(sql`
      select channel, product_id, stock, days_cover, ads_running
      from ${schemaName}.v_stock_cover('2026-12-01', ${LIMITS.stockCoverDays}, ${TZ})
      where channel <> 'shopify' and days_cover < 7`);
    expect(cover).toEqual([
      {
        channel: lowStockWithAds.channel,
        product_id: lowStockWithAds.productId,
        stock: lowStockWithAds.stock,
        days_cover: lowStockWithAds.days,
        ads_running: true,
      },
    ]);

    const gaps = await demo.database.db.execute(sql`
      select l.channel, l.product_id, l.price_paise, round(100.0 * (p.mrp_paise - l.price_paise) / p.mrp_paise)::int as gap_pct
      from ${schemaName}.listings l join ${schemaName}.products p using (product_id)
      where abs(p.mrp_paise - l.price_paise) > 0.1 * p.mrp_paise`);
    expect(gaps).toEqual([
      {
        channel: priceGap.channel,
        product_id: priceGap.productId,
        price_paise: String(priceGap.pricePaise),
        gap_pct: 15,
      },
    ]);

    const wasted = await demo.database.db.execute(sql`
      select search_term from ${schemaName}.search_term_daily
      where platform = 'amazon_ads' and date >= '2026-11-17' and date < '2026-12-01'
      group by search_term having sum(spend_paise) > 0 and sum(platform_orders) = 0
      order by search_term`);
    expect(wasted.map((row) => row["search_term"])).toEqual([...wastedSearchTerms].toSorted());
  });
});

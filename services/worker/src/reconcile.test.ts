import { formatInr, formatInrCompact } from "@citeladder/core";
import { cleanSchemaName } from "@citeladder/db";
import { testDatabaseUrl } from "@citeladder/db/testing";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { createDemoClient, runInline, type DemoClient } from "./test-support.ts";

const adminUrl = testDatabaseUrl();
const NOVEMBER = { from: "2026-11-01", to: "2026-12-01" } as const;
const OCTOBER = { from: "2026-10-01", to: "2026-11-01" } as const;
const TZ = "Asia/Kolkata";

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
  units: int,
  revenue_paise: int,
  ad_spend_paise: nullableInt,
  margin_paise: nullableInt,
  return_rate: nullableFloat,
});

function times(value: number | null): string {
  return value === null ? "—" : `${value.toFixed(1)}×`;
}

describe.skipIf(adminUrl === undefined)("demo numbers reconcile with the mockups (Nov 2026)", () => {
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
    await runInline(demo, ["pull_engines", "ingest_shopify", "ingest_ads"]);
  }, 180_000);

  afterAll(async () => {
    await demo.database.close();
  });

  it("Home: KPI cards", async () => {
    const [november] = await view("v_home_kpis", NOVEMBER, homeSchema);
    const [october] = await view("v_home_kpis", OCTOBER, homeSchema);
    expect(november).toBeDefined();
    expect(october).toBeDefined();
    const now = homeSchema.parse(november);
    const before = homeSchema.parse(october);
    expect({
      attributed: formatInrCompact(now.matched_revenue_paise),
      orders: now.matched_orders,
      growth: Math.round((now.matched_revenue_paise / before.matched_revenue_paise - 1) * 100),
      spendPaise: now.spend_paise,
      returnOnSpend: times(now.return_on_spend),
      newContacts: now.new_contacts,
    }).toEqual({
      attributed: "₹4.8L",
      orders: 214,
      growth: 18,
      spendPaise: 12_640_000,
      returnOnSpend: "3.8×",
      newContacts: 1_240,
    });
  });

  it("Home: by channel", async () => {
    const rows = await view("v_channel_summary", NOVEMBER, channelSchema);
    const shown = rows.map((row) => ({
      channel: row.channel,
      spend: row.spend_paise === null ? "—" : formatInr(row.spend_paise),
      sent: row.sent,
      clicks: row.clicks,
      orders: row.orders,
      revenue: row.revenue_paise >= 10_000_000 ? formatInrCompact(row.revenue_paise) : formatInr(row.revenue_paise),
      return: row.spend_paise === null || row.spend_paise === 0 ? "—" : times(row.revenue_paise / row.spend_paise),
    }));
    expect(shown).toEqual([
      {
        channel: "meta_ads",
        spend: "₹78,000",
        sent: null,
        clicks: 6_200,
        orders: 96,
        revenue: "₹2.1L",
        return: "2.7×",
      },
      {
        channel: "google_ads",
        spend: "₹42,000",
        sent: null,
        clicks: 3_100,
        orders: 61,
        revenue: "₹1.4L",
        return: "3.3×",
      },
      {
        channel: "whatsapp",
        spend: "₹6,400",
        sent: 5_200,
        clicks: 1_900,
        orders: 31,
        revenue: "₹71,000",
        return: "11.1×",
      },
      { channel: "email", spend: "₹0", sent: 18_400, clicks: 1_050, orders: 22, revenue: "₹48,000", return: "—" },
      { channel: "social", spend: "—", sent: null, clicks: null, orders: 4, revenue: "₹9,000", return: "—" },
    ]);
  });

  it("Revenue truth: cards, claims by channel and orders with no campaign", async () => {
    const [truth] = await view("v_revenue_truth", NOVEMBER, truthSchema);
    const summary = truthSchema.parse(truth);
    const unmatched = Object.values(summary.unmatched_by_source);
    expect({
      shopify: [formatInrCompact(summary.shopify_revenue_paise), summary.shopify_orders],
      matched: [formatInrCompact(summary.matched_revenue_paise), summary.matched_orders],
      claimed: formatInrCompact(summary.claimed_revenue_paise ?? Number.NaN),
      overClaimed: summary.over_claimed_orders,
      paidLanded: summary.paid_landed_orders,
      noCampaign: [
        unmatched.reduce((sum, row) => sum + row.orders, 0),
        formatInrCompact(unmatched.reduce((sum, row) => sum + row.revenue_paise, 0)),
      ],
      bySource: summary.unmatched_by_source,
    }).toEqual({
      shopify: ["₹9.6L", 402],
      matched: ["₹4.8L", 214],
      claimed: "₹6.1L",
      overClaimed: 38,
      paidLanded: 212,
      noCampaign: [188, "₹4.8L"],
      bySource: {
        direct: { orders: 96, revenue_paise: 23_200_000 },
        organic: { orders: 52, revenue_paise: 13_000_000 },
        referral: { orders: 31, revenue_paise: 9_600_000 },
        ai_assistant: { orders: 9, revenue_paise: 2_400_000 },
      },
    });

    const channels = await view("v_channel_summary", NOVEMBER, channelSchema);
    expect(
      channels.map((row) => ({
        channel: row.channel,
        claimed: row.claimed_orders,
        matched: row.orders,
        claimedPaise: row.claimed_revenue_paise,
        matchedPaise: row.revenue_paise,
      })),
    ).toEqual([
      { channel: "meta_ads", claimed: 168, matched: 96, claimedPaise: 29_000_000, matchedPaise: 21_000_000 },
      { channel: "google_ads", claimed: 82, matched: 61, claimedPaise: 20_000_000, matchedPaise: 14_000_000 },
      { channel: "whatsapp", claimed: 31, matched: 31, claimedPaise: 7_100_000, matchedPaise: 7_100_000 },
      { channel: "email", claimed: 24, matched: 22, claimedPaise: 5_200_000, matchedPaise: 4_800_000 },
      { channel: "social", claimed: null, matched: 4, claimedPaise: null, matchedPaise: 900_000 },
    ]);
  });

  it("Products: MRP, stock, ZOLA returns and low stock for the nine products", async () => {
    const rows = await view("v_product_margin", NOVEMBER, productSchema);
    const byTitle = new Map(rows.map((row) => [row.title, row]));
    const zola = "ZOLA Natural Melange knitted king bed cover set (6 pcs)";
    const expected: readonly (readonly [string, string, number])[] = [
      ["Zig Zag Wreath Green knitted king bed cover set (6 pcs)", "₹12,999", 42],
      ["Waseme Nutmeg and Rosy Brown king bed cover set (6 pcs)", "₹12,999", 35],
      ["Zig Zag Kelp Brown knitted king bed cover set (6 pcs)", "₹12,999", 28],
      ["Baby blanket and soft toy gift set", "₹2,499", 210],
      ["Cushion cover set of 5", "₹1,999", 160],
      ["Cecilia Ivory embroidered king bed cover set (4 pcs)", "₹11,999", 19],
      ["Knitted cotton AC blanket, double", "₹1,799", 340],
      ["Pathway Monument Grey king bed cover set (3 pcs)", "₹10,999", 24],
      [zola, "₹12,999", 3],
    ];
    expect(
      expected.map(([title]) => {
        const row = byTitle.get(title);
        return row === undefined ? [title, "missing"] : [title, formatInr(row.mrp_paise), row.stock];
      }),
    ).toEqual(expected);
    expect(rows).toHaveLength(expected.length);
    expect(Math.round((byTitle.get(zola)?.return_rate ?? Number.NaN) * 100)).toBe(18);
    expect(rows.filter((row) => (row.stock ?? Number.POSITIVE_INFINITY) < 10).map((row) => row.title)).toEqual([zola]);
  });
});

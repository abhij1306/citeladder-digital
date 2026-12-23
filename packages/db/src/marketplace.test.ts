import { readFileSync } from "node:fs";
import { DEFAULT_TIMEZONE, LIMITS, periodRange } from "@citeladder/core";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cleanSchemaName } from "./clean.ts";
import { createClient } from "./clients.ts";
import { channelMix, marketplaceDataDays, salesChannels } from "./marketplaces.ts";
import { hasProducts } from "./products.ts";
import { createTestDatabase, pgErrorCode, testDatabaseUrl, type TestDatabase } from "./test-database.ts";

const adminUrl = testDatabaseUrl();
const PERMISSION_DENIED = "42501";
const CHECK_VIOLATION = "23514";
const UNIQUE_VIOLATION = "23505";
const SHOPIFY_FIXTURE = readFileSync(new URL("../test/clean-fixture.sql", import.meta.url), "utf8");
const MARKETPLACE_FIXTURE = readFileSync(new URL("../test/marketplace-fixture.sql", import.meta.url), "utf8");
const NOVEMBER = `'2026-11-01', '2026-12-01'`;
const SHOPIFY_VIEWS = [
  `v_home_kpis(${NOVEMBER})`,
  `v_revenue_truth(${NOVEMBER})`,
  `v_product_margin(${NOVEMBER})`,
  `v_channel_summary(${NOVEMBER})`,
  `v_campaign_summary(${NOVEMBER})`,
  `campaign_calendar(${NOVEMBER})`,
  `product_returns('2026-12-01')`,
] as const;

describe.skipIf(adminUrl === undefined)("marketplace channel tables and views", () => {
  let database: TestDatabase;
  let probe: postgres.Sql;
  let a: string;
  let b: string;
  let shopifyBefore: readonly unknown[][];

  async function rowsOf(query: string, role?: string): Promise<unknown[]> {
    return probe.begin(async (tx) => {
      if (role !== undefined) await tx.unsafe(`set local role "${role}"`);
      const [result] = await tx.unsafe<{ rows: unknown[] }[]>(
        `select coalesce(json_agg(t), '[]'::json) as rows from (${query}) t`,
      );
      return result?.rows ?? [];
    });
  }

  async function failureOf(query: string, role?: string): Promise<string> {
    try {
      await probe.begin(async (tx) => {
        if (role !== undefined) await tx.unsafe(`set local role "${role}"`);
        await tx.unsafe(query);
      });
      return "none";
    } catch (error) {
      return pgErrorCode(error);
    }
  }

  const shopifyViews = () => Promise.all(SHOPIFY_VIEWS.map((view) => rowsOf(`select * from "c_${a}".${view}`)));

  beforeAll(async () => {
    database = await createTestDatabase(adminUrl ?? "");
    probe = postgres(database.url, { max: 1, onnotice: () => undefined });
    a = `${database.prefix}_a`;
    b = `${database.prefix}_b`;
    await createClient(database.db, { client: { slug: a, name: "Client A" }, actor: "test" });
    await createClient(database.db, { client: { slug: b, name: "Client B" }, actor: "test" });
    await probe.unsafe(SHOPIFY_FIXTURE.replaceAll("c_template", cleanSchemaName(a))).simple();
    shopifyBefore = await shopifyViews();
    await probe.unsafe(MARKETPLACE_FIXTURE.replaceAll("c_template", cleanSchemaName(a))).simple();
  });

  afterAll(async () => {
    await probe.end({ timeout: 5 });
    await database.close();
  });

  it("keeps every Shopify view unchanged when marketplace orders, fees and ads arrive", async () => {
    expect(await shopifyViews()).toEqual(shopifyBefore);
  });

  it("splits home KPIs by channel with the Shopify row equal to v_home_kpis", async () => {
    const [home] = await rowsOf(`select orders, revenue_paise, ad_spend_paise from "c_${a}".v_home_kpis(${NOVEMBER})`);
    expect(await rowsOf(`select * from "c_${a}".v_home_kpis_by_channel(${NOVEMBER})`)).toEqual([
      { channel: "shopify", fees_paise: null, ...(home as object) },
      { channel: "amazon", orders: 2, revenue_paise: 1_400_000, fees_paise: 612_894, ad_spend_paise: 310_000 },
      { channel: "flipkart", orders: 2, revenue_paise: 330_000, fees_paise: 38_350, ad_spend_paise: null },
      { channel: "blinkit", orders: 1, revenue_paise: 199_900, fees_paise: 58_971, ad_spend_paise: null },
      { channel: "zepto", orders: 1, revenue_paise: 90_000, fees_paise: 26_550, ad_spend_paise: null },
    ]);
  });

  it("computes margin per product and channel after fees and ads, unknown where cost, fees or ad data are missing", async () => {
    const rows = await rowsOf(
      `select channel, product_id, units, revenue_paise, fees_paise, ad_spend_paise, margin_paise
       from "c_${a}".v_product_margin_by_channel(${NOVEMBER}) where channel <> 'shopify'`,
    );
    expect(rows).toEqual([
      {
        channel: "amazon",
        product_id: "p2",
        units: 2,
        revenue_paise: 300_000,
        fees_paise: 77_998,
        ad_spend_paise: 10_000,
        margin_paise: -12_398,
      },
      {
        channel: "amazon",
        product_id: "p1",
        units: 1,
        revenue_paise: 1_100_000,
        fees_paise: 514_896,
        ad_spend_paise: 300_000,
        margin_paise: -314_896,
      },
      {
        channel: "blinkit",
        product_id: "p2",
        units: 1,
        revenue_paise: 199_900,
        fees_paise: 58_971,
        ad_spend_paise: null,
        margin_paise: 28_729,
      },
      {
        channel: "flipkart",
        product_id: "p2",
        units: 2,
        revenue_paise: 330_000,
        fees_paise: null,
        ad_spend_paise: null,
        margin_paise: null,
      },
      {
        channel: "zepto",
        product_id: "unlisted-sku",
        units: 1,
        revenue_paise: 90_000,
        fees_paise: 26_550,
        ad_spend_paise: null,
        margin_paise: null,
      },
    ]);
    const shopify = await rowsOf(
      `select product_id, units, revenue_paise, ad_spend_paise, margin_paise
       from "c_${a}".v_product_margin_by_channel(${NOVEMBER}) where channel = 'shopify'`,
    );
    expect(shopify).toEqual(
      await rowsOf(
        `select product_id, units, revenue_paise, ad_spend_paise, margin_paise from "c_${a}".v_product_margin(${NOVEMBER})`,
      ),
    );
  });

  it("mixes channels with shares that sum to one and settlement fees inside fees and margin", async () => {
    const rows = await rowsOf(
      `select channel, revenue_share, fees_paise, margin_paise, out_of_stock_listings, last_order_on
       from "c_${a}".v_channel_mix(${NOVEMBER})`,
    );
    const shares = rows.map((row) => (row as { revenue_share: number }).revenue_share);
    expect(shares.reduce((sum, share) => sum + share, 0)).toBeCloseTo(1, 10);
    expect(rows.slice(1)).toEqual([
      {
        channel: "amazon",
        revenue_share: expect.any(Number),
        fees_paise: 612_894,
        margin_paise: -347_294,
        out_of_stock_listings: 1,
        last_order_on: "2026-11-26",
      },
      {
        channel: "flipkart",
        revenue_share: expect.any(Number),
        fees_paise: 38_350,
        margin_paise: null,
        out_of_stock_listings: 0,
        last_order_on: "2026-11-21",
      },
      {
        channel: "blinkit",
        revenue_share: expect.any(Number),
        fees_paise: 58_971,
        margin_paise: 28_729,
        out_of_stock_listings: 0,
        last_order_on: "2026-11-28",
      },
      {
        channel: "zepto",
        revenue_share: expect.any(Number),
        fees_paise: 26_550,
        margin_paise: null,
        out_of_stock_listings: 0,
        last_order_on: "2026-11-22",
      },
    ]);
  });

  it("lists the same sales channels in the same order as the channel mix", async () => {
    const query = {
      clientId: a,
      timeZone: DEFAULT_TIMEZONE,
      period: periodRange({ kind: "month", month: "2026-11" }, DEFAULT_TIMEZONE),
    };
    const channels = await salesChannels(database.db, query);
    expect(channels).toEqual(["shopify", "amazon", "flipkart", "blinkit", "zepto"]);
    expect(channels).toEqual((await channelMix(database.db, query)).map((row) => row.channel));
    expect(await salesChannels(database.db, { ...query, clientId: b })).toEqual([]);
  });

  it("says whether a client has any product", async () => {
    expect(await hasProducts(database.db, a)).toBe(true);
    expect(await hasProducts(database.db, b)).toBe(false);
  });

  it("nets returns and shares the order discount per line of counted orders only", async () => {
    const schema = `"c_${a}"`;
    await probe.unsafe(
      `insert into ${schema}.orders (order_id, created_at, total_paise, discount_paise, financial_status, channel)
         values ('m1', '2026-07-05T06:00:00Z', 25000, 5000, 'paid', 'myntra'),
           ('m2', '2026-07-06T06:00:00Z', 10000, 0, 'refunded', 'myntra');
       insert into ${schema}.order_lines (order_id, line_no, product_id, qty, price_paise, refunded_qty)
         values ('m1', 1, 'p1', 2, 10000, 1), ('m1', 2, 'p2', 1, 30000, 0), ('m2', 1, 'p1', 1, 10000, 0)`,
    );
    expect(await rowsOf(`select * from ${schema}.channel_lines('2026-07-01', '2026-08-01') order by line_no`)).toEqual([
      { channel: "myntra", order_id: "m1", line_no: 1, product_id: "p1", units: 1, revenue_paise: 8_750 },
      { channel: "myntra", order_id: "m1", line_no: 2, product_id: "p2", units: 1, revenue_paise: 26_250 },
    ]);
  });

  it("reports days of stock cover per channel with ad spend on the last day", async () => {
    const rows = await rowsOf(
      `select channel, product_id, stock, units_sold, days_cover, ad_spend_paise, ads_running
       from "c_${a}".v_stock_cover('2026-12-01', ${LIMITS.stockCoverDays}) where channel <> 'shopify'`,
    );
    expect(rows).toEqual([
      {
        channel: "amazon",
        product_id: "p2",
        stock: 6,
        units_sold: 2,
        days_cover: 42,
        ad_spend_paise: 10_000,
        ads_running: true,
      },
      {
        channel: "flipkart",
        product_id: "p2",
        stock: 50,
        units_sold: 2,
        days_cover: 350,
        ad_spend_paise: null,
        ads_running: null,
      },
      {
        channel: "amazon",
        product_id: "p1",
        stock: 0,
        units_sold: 0,
        days_cover: null,
        ad_spend_paise: 0,
        ads_running: false,
      },
    ]);
  });

  it("refuses buyer data on marketplace orders and rows the code never writes", async () => {
    const schema = `"c_${a}"`;
    expect(
      await failureOf(
        `insert into ${schema}.orders (order_id, created_at, total_paise, financial_status, channel, customer_key)
         values ('a9', now(), 1, 'paid', 'amazon', '${"a".repeat(64)}')`,
      ),
    ).toBe(CHECK_VIOLATION);
    expect(
      await failureOf(
        `insert into ${schema}.orders (order_id, created_at, total_paise, financial_status, channel) values ('x9', now(), 1, 'paid', 'ebay')`,
      ),
    ).toBe(CHECK_VIOLATION);
    expect(
      await failureOf(
        `insert into ${schema}.ad_daily (platform, campaign_id, ad_id, date, spend_paise, impressions, clicks, platform_orders, platform_revenue_paise, product_id)
         values ('meta', 'm1', 'a9', '2026-11-09', 0, 0, 0, 0, 0, 'p1')`,
      ),
    ).toBe(CHECK_VIOLATION);
    expect(
      await failureOf(
        `insert into ${schema}.product_channel_map (channel, channel_product_id, product_id, match_status) values ('amazon', 'B0X', 'p1', 'unmatched')`,
      ),
    ).toBe(CHECK_VIOLATION);
    expect(
      await failureOf(
        `insert into ${schema}.marketplace_fees (fee_id, channel, posted_at, commission_paise) values ('fx', 'amazon', now(), 1)`,
      ),
    ).toBe(CHECK_VIOLATION);
  });

  it("keeps one imported report per channel, type and period and lists rejections", async () => {
    const report = (state: string) =>
      `insert into "c_${a}".report_imports (channel, report_type, period_from, period_to, state, rows_read, rows_rejected, rejections, uploaded_by)
       values ('blinkit', 'sales_v1', '2026-11-01', '2026-12-01', '${state}', 10, 1, '[{"row": 4, "reason": "missing SKU"}]', 'user-1')`;
    expect(await failureOf(report("imported"))).toBe("none");
    expect(await failureOf(report("imported"))).toBe(UNIQUE_VIOLATION);
    expect(await failureOf(report("rejected"))).toBe("none");
    expect(
      await failureOf(
        `insert into "c_${a}".report_imports (channel, report_type, period_from, period_to, state, rows_read, rows_rejected, rejections, uploaded_by)
         values ('zepto', 'sales_v1', '2026-11-01', '2026-12-01', 'rejected', 1, 1, '[{"row": 1, "reason": "bad", "cell": "a@b"}]', 'user-1')`,
      ),
    ).toBe(CHECK_VIOLATION);
    expect(
      await failureOf(
        `insert into "c_${a}".report_imports (channel, report_type, period_from, period_to, state, rows_read, rows_rejected, uploaded_by)
         values ('zepto', 'sales_v1', '2026-11-01', '2026-11-01', 'imported', 1, 0, 'user-1')`,
      ),
    ).toBe(CHECK_VIOLATION);
  });

  it("takes each marketplace's last data day from its orders or a later imported report, in the client's time zone", async () => {
    await probe.unsafe(
      `insert into "c_${b}".orders (order_id, created_at, total_paise, financial_status, channel)
         values ('s1', '2026-11-30T06:00:00Z', 100, 'paid', 'shopify'),
           ('a1', '2026-11-10T20:00:00Z', 100, 'paid', 'amazon'), ('a2', '2026-11-02T06:00:00Z', 100, 'paid', 'amazon'),
           ('b1', '2026-11-10T06:00:00Z', 100, 'paid', 'blinkit'), ('z1', '2026-11-20T06:00:00Z', 100, 'paid', 'zepto');
       insert into "c_${b}".report_imports (channel, report_type, period_from, period_to, state, rows_read, rows_rejected, uploaded_by)
         values ('blinkit', 'sales_v1', '2026-11-01', '2026-11-16', 'imported', 3, 0, 'user-1'),
           ('zepto', 'sales_v1', '2026-11-01', '2026-11-16', 'imported', 3, 0, 'user-1'),
           ('nykaa', 'sales_v1', '2026-11-01', '2026-11-08', 'imported', 3, 0, 'user-1'),
           ('myntra', 'sales_v1', '2026-11-01', '2026-11-08', 'imported', 0, 0, 'user-1'),
           ('flipkart', 'sales_v1', '2026-11-01', '2026-11-08', 'rejected', 3, 3, 'user-1')`,
    );
    const days = (timeZone: string) => marketplaceDataDays(database.db, { clientId: b, timeZone });
    expect(await days(DEFAULT_TIMEZONE)).toEqual([
      { channel: "amazon", lastOn: "2026-11-11" },
      { channel: "blinkit", lastOn: "2026-11-15" },
      { channel: "zepto", lastOn: "2026-11-20" },
      { channel: "nykaa", lastOn: "2026-11-07" },
    ]);
    expect((await days("UTC"))[0]).toEqual({ channel: "amazon", lastOn: "2026-11-10" });
  });

  it("lets each client's agent role read its own marketplace data and nothing of another client", async () => {
    const roleA = `agent_ro_${a}`;
    const roleB = `agent_ro_${b}`;
    expect(await rowsOf(`select count(*)::int as n from "c_${a}".listings`, roleA)).toEqual([{ n: 3 }]);
    expect(await rowsOf(`select channel from "c_${a}".v_channel_mix(${NOVEMBER})`, roleA)).toHaveLength(5);
    await Promise.all(
      [
        `select * from "c_${a}".listings`,
        `select * from "c_${a}".marketplace_fees`,
        `select * from "c_${a}".product_channel_map`,
        `select * from "c_${a}".search_term_daily`,
        `select * from "c_${a}".report_imports`,
        `select * from "c_${a}".v_channel_mix(${NOVEMBER})`,
      ].map(async (query) => expect(await failureOf(query, roleB)).toBe(PERMISSION_DENIED)),
    );
  });
});

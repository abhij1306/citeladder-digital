import { readFileSync } from "node:fs";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cleanSchemaName } from "./clean.ts";
import { createClient } from "./clients.ts";
import { importReport, newestReportDay, type ReportImportResult, type ReportUpload } from "./report-imports.ts";
import { createTestDatabase, testDatabaseUrl, type TestDatabase } from "./test-database.ts";

const adminUrl = testDatabaseUrl();

function sample(name: string): string {
  return readFileSync(new URL(`../../../mocks/fixtures/reports/${name}.csv`, import.meta.url), "utf8");
}

describe.skipIf(adminUrl === undefined)("report import", () => {
  let database: TestDatabase;
  let probe: postgres.Sql;
  let a: string;
  let b: string;

  const upload = (input: Partial<ReportUpload> & Pick<ReportUpload, "channel" | "reportType" | "csv">) =>
    importReport(database.db, {
      clientId: a,
      periodFrom: "2026-11-01",
      periodTo: "2026-12-01",
      uploadedBy: "marketer@test",
      ...input,
    });

  async function rows(query: string): Promise<unknown[]> {
    return probe.unsafe(query.replaceAll("c_x", cleanSchemaName(a)));
  }

  function imported(result: ReportImportResult) {
    if (result.kind !== "imported") throw new Error(`expected an import, got ${JSON.stringify(result)}`);
    return result;
  }

  beforeAll(async () => {
    database = await createTestDatabase(adminUrl ?? "");
    probe = postgres(database.url, { max: 1, onnotice: () => undefined });
    a = `${database.prefix}_a`;
    b = `${database.prefix}_b`;
    await createClient(database.db, { client: { slug: a, name: "Client A" }, actor: "test" });
    await createClient(database.db, { client: { slug: b, name: "Client B" }, actor: "test" });
    await rows(`
      insert into c_x.products (product_id, title, handle, mrp_paise, cost_paise, status) values
        ('p5', 'Cushion cover set', 'cushions', 99900, 30000, 'active'),
        ('p7', 'AC blanket', 'ac-blanket', 199900, 80000, 'active');
      insert into c_x.product_channel_map (channel, channel_product_id, product_id, match_status) values
        ('blinkit', 'BLINKIT-DHT-00005', 'p5', 'confirmed'),
        ('blinkit', 'BLINKIT-DHT-00007', 'p7', 'suggested'),
        ('flipkart', 'BDCFDHT000000005', 'p5', 'confirmed');
      insert into c_x.orders (order_id, created_at, total_paise, financial_status, channel)
        values ('BLK-OLD-1', '2026-11-10T10:00:00+05:30', 50000, 'paid', 'blinkit'),
               ('BLK-DEC-1', '2026-12-01T00:00:00+05:30', 70000, 'paid', 'blinkit');
      insert into c_x.order_lines (order_id, line_no, product_id, qty, price_paise)
        values ('BLK-OLD-1', 1, 'p5', 1, 50000), ('BLK-DEC-1', 1, 'p5', 1, 70000);`);
  });

  afterAll(async () => {
    await probe.end({ timeout: 5 });
    await database.close();
  });

  it("imports a quick-commerce sales report as channel orders with mapped products and no buyer data", async () => {
    const result = imported(
      await upload({ channel: "blinkit", reportType: "sales_daily", csv: sample("blinkit-sales_daily") }),
    );
    expect(result).toMatchObject({ rowsRead: 5, replaced: false });
    expect(
      await rows(`
        select l.product_id, l.qty::int, l.price_paise::int, o.total_paise::int,
          o.customer_key, (o.created_at at time zone 'Asia/Kolkata')::date::text as day
        from c_x.orders o join c_x.order_lines l using (order_id)
        where o.channel = 'blinkit' order by day, l.product_id`),
    ).toEqual([
      { product_id: "p5", qty: 3, price_paise: 79_900, total_paise: 239_700, customer_key: null, day: "2026-11-01" },
      { product_id: "p7", qty: 2, price_paise: 179_900, total_paise: 359_800, customer_key: null, day: "2026-11-01" },
      { product_id: "p5", qty: 1, price_paise: 79_900, total_paise: 79_900, customer_key: null, day: "2026-11-02" },
      { product_id: "p7", qty: 4, price_paise: 179_900, total_paise: 719_600, customer_key: null, day: "2026-11-03" },
      {
        product_id: "BLINKIT-DHT-00099",
        qty: 1,
        price_paise: 119_900,
        total_paise: 119_900,
        customer_key: null,
        day: "2026-11-04",
      },
      { product_id: "p5", qty: 1, price_paise: 70_000, total_paise: 70_000, customer_key: null, day: "2026-12-01" },
    ]);
    expect(
      await rows(
        `select match_status, product_id from c_x.product_channel_map where channel_product_id = 'BLINKIT-DHT-00099'`,
      ),
    ).toEqual([{ match_status: "unmatched", product_id: null }]);
    expect(await newestReportDay(database.db, { clientId: a, channel: "blinkit" })).toBe("2026-11-30");
  });

  it("replaces the same period on re-upload without duplicating orders or imports", async () => {
    const before = await rows(`select order_id from c_x.orders where channel = 'blinkit' order by order_id`);
    const again = imported(
      await upload({ channel: "blinkit", reportType: "sales_daily", csv: sample("blinkit-sales_daily") }),
    );
    expect(again.replaced).toBe(true);
    expect(await rows(`select order_id from c_x.orders where channel = 'blinkit' order by order_id`)).toEqual(before);
    const shorter = sample("blinkit-sales_daily").split("\r\n").slice(0, 3).join("\r\n");
    imported(await upload({ channel: "blinkit", reportType: "sales_daily", csv: shorter }));
    expect(await rows(`select count(*)::int as n from c_x.orders where channel = 'blinkit'`)).toEqual([{ n: 3 }]);
    expect(
      await rows(`select state, rows_read from c_x.report_imports where channel = 'blinkit' and state = 'imported'`),
    ).toEqual([{ state: "imported", rows_read: 2 }]);
  });

  it("rejects a malformed report whole with reasons and writes none of its rows", async () => {
    const csv =
      "Date,Item ID,City,Quantity Sold,GMV\n2026-11-05,BLINKIT-DHT-00005,Delhi,1,799\n2026-11-06,,Delhi,0,x\n";
    const result = await upload({ channel: "blinkit", reportType: "sales_daily", csv });
    expect(result).toMatchObject({
      kind: "rejected",
      rowsRead: 2,
      rowsRejected: 1,
      rejections: [
        {
          row: 3,
          reason:
            "Item ID is empty; Quantity Sold must be at least 1; GMV is not a rupee amount, such as 1499 or 1499.50",
        },
      ],
    });
    expect(await rows(`select count(*)::int as n from c_x.orders where channel = 'blinkit'`)).toEqual([{ n: 3 }]);
    expect(
      await rows(`select rows_read, rows_rejected, rejections from c_x.report_imports where state = 'rejected'`),
    ).toEqual([{ rows_read: 2, rows_rejected: 1, rejections: result.kind === "rejected" ? result.rejections : [] }]);
  });

  it("refuses an upload whose period overlaps a different imported period, and an unknown report type", async () => {
    const overlap = await upload({
      channel: "blinkit",
      reportType: "sales_daily",
      csv: sample("blinkit-sales_daily"),
      periodFrom: "2026-10-15",
      periodTo: "2026-11-15",
    });
    expect(overlap).toMatchObject({
      kind: "rejected",
      rejections: [{ row: 0, reason: expect.stringContaining("2026-11-01 to 2026-12-01 overlaps") as unknown }],
    });
    expect(await upload({ channel: "zepto", reportType: "inventory", csv: "a\n1\n" })).toMatchObject({
      kind: "rejected",
      rejections: [{ row: 0, reason: "No parser for zepto reports of type inventory." }],
    });
  });

  it("imports order reports with fees, cancellations and returns", async () => {
    imported(await upload({ channel: "myntra", reportType: "orders", csv: sample("myntra-orders") }));
    expect(
      await rows(`
        select o.total_paise::int, o.financial_status, o.cancelled_at is not null as cancelled, o.region_state,
          l.refunded_qty::int, f.commission_paise::int, f.shipping_paise::int
        from c_x.orders o join c_x.order_lines l using (order_id)
        join c_x.marketplace_fees f on f.order_id = l.order_id and f.line_no = l.line_no
        where o.channel = 'myntra' order by o.created_at`),
    ).toEqual([
      {
        total_paise: 84_900,
        financial_status: "paid",
        cancelled: false,
        region_state: "Karnataka",
        refunded_qty: 0,
        commission_paise: 16_980,
        shipping_paise: 6_500,
      },
      {
        total_paise: 189_900,
        financial_status: "paid",
        cancelled: false,
        region_state: "Maharashtra",
        refunded_qty: 0,
        commission_paise: 37_980,
        shipping_paise: 8_500,
      },
      {
        total_paise: 169_800,
        financial_status: "paid",
        cancelled: true,
        region_state: "Delhi",
        refunded_qty: 0,
        commission_paise: 0,
        shipping_paise: 0,
      },
      {
        total_paise: 189_900,
        financial_status: "refunded",
        cancelled: false,
        region_state: "Tamil Nadu",
        refunded_qty: 1,
        commission_paise: 37_980,
        shipping_paise: 17_000,
      },
    ]);
    expect(
      await rows(
        `select orders::int, revenue_paise::int from c_x.v_home_kpis_by_channel('2026-11-01', '2026-12-01') where channel = 'myntra'`,
      ),
    ).toEqual([{ orders: 2, revenue_paise: 274_800 }]);
  });

  it("imports a Flipkart ads report into daily ad stats and campaigns, replacing the platform's period", async () => {
    await rows(`
      insert into c_x.ad_daily (platform, campaign_id, ad_id, date, spend_paise, impressions, clicks, platform_orders, platform_revenue_paise)
      values ('flipkart_ads', 'FKPLA-OLD', 'old', '2026-11-20', 1000, 10, 1, 0, 0),
             ('flipkart_ads', 'FKPLA-OLD', 'old', '2026-10-31', 1000, 10, 1, 0, 0)`);
    const result = imported(
      await upload({ channel: "flipkart", reportType: "ads_fsn_daily", csv: sample("flipkart-ads_fsn_daily") }),
    );
    expect(result.rowsRead).toBe(5);
    expect(
      await rows(`
        select campaign_id, ad_id, date::text, spend_paise::int, platform_orders::int, product_id
        from c_x.ad_daily where platform = 'flipkart_ads' order by date, ad_id`),
    ).toEqual([
      {
        campaign_id: "FKPLA-OLD",
        ad_id: "old",
        date: "2026-10-31",
        spend_paise: 1000,
        platform_orders: 0,
        product_id: null,
      },
      {
        campaign_id: "FKPLA-1001",
        ad_id: "AG-11:BDCFDHT000000003",
        date: "2026-11-01",
        spend_paise: 30_800,
        platform_orders: 1,
        product_id: null,
      },
      {
        campaign_id: "FKPLA-1001",
        ad_id: "AG-11:BDCFDHT000000005",
        date: "2026-11-01",
        spend_paise: 85_400,
        platform_orders: 4,
        product_id: "p5",
      },
      {
        campaign_id: "FKPLA-1001",
        ad_id: "AG-11:BDCFDHT000000003",
        date: "2026-11-02",
        spend_paise: 26_600,
        platform_orders: 0,
        product_id: null,
      },
      {
        campaign_id: "FKPLA-1001",
        ad_id: "AG-11:BDCFDHT000000005",
        date: "2026-11-02",
        spend_paise: 77_000,
        platform_orders: 2,
        product_id: "p5",
      },
      {
        campaign_id: "FKPLA-1002",
        ad_id: "AG-21:BDCFDHT000000001",
        date: "2026-11-03",
        spend_paise: 98_000,
        platform_orders: 3,
        product_id: null,
      },
    ]);
    expect(
      await rows(`select campaign_id, name from c_x.campaigns where platform = 'flipkart_ads' order by campaign_id`),
    ).toEqual([
      { campaign_id: "FKPLA-1001", name: "Cushion covers PLA" },
      { campaign_id: "FKPLA-1002", name: "Bed covers brand" },
    ]);
  });

  it("writes only to the uploading client's schema", async () => {
    const other = await probe.unsafe(`select count(*)::int as n from "${cleanSchemaName(b)}".orders`);
    expect(other).toEqual([{ n: 0 }]);
    expect(await newestReportDay(database.db, { clientId: b, channel: "blinkit" })).toBeNull();
  });
});

import { readFileSync } from "node:fs";
import { LIMITS } from "@citeladder/core";
import { describe, expect, it } from "vitest";
import { parseReport, REPORT_FORMATS, reportFormat, type ReportFormat, type ReportParse } from "./report-formats.ts";

const NOVEMBER = { from: "2026-11-01", to: "2026-12-01" };

function sampleReport(entry: Pick<ReportFormat, "channel" | "reportType">): string {
  return readFileSync(
    new URL(`../../../mocks/fixtures/reports/${entry.channel}-${entry.reportType}.csv`, import.meta.url),
    "utf8",
  );
}

function formatOf(channel: string, reportType: string): ReportFormat {
  const entry = reportFormat(channel, reportType);
  if (entry === null) throw new Error(`no format ${channel}/${reportType}`);
  return entry;
}

function rejections(result: ReportParse) {
  if (result.kind !== "rejected") throw new Error("expected a rejected report");
  return result;
}

describe("report formats", () => {
  it("parses every sample portal report with its own format", () => {
    expect(REPORT_FORMATS.map((entry) => `${entry.channel}/${entry.reportType}`)).toEqual([
      "flipkart/ads_fsn_daily",
      "blinkit/sales_daily",
      "zepto/sales_daily",
      "instamart/sales_daily",
      "myntra/orders",
      "nykaa/orders",
    ]);
    for (const entry of REPORT_FORMATS) {
      const result = parseReport(entry, { csv: sampleReport(entry), period: NOVEMBER });
      expect(result.kind, `${entry.channel}/${entry.reportType}`).toBe("parsed");
    }
  });

  it("reads Flipkart ads rows as spend, views, clicks, units and revenue in paise", () => {
    const entry = formatOf("flipkart", "ads_fsn_daily");
    const result = parseReport(entry, { csv: sampleReport(entry), period: NOVEMBER });
    if (result.kind !== "parsed" || result.report.kind !== "ads") throw new Error("expected ads rows");
    expect(result.rowsRead).toBe(5);
    expect(result.report.rows[0]).toEqual({
      row: 2,
      date: "2026-11-01",
      campaignId: "FKPLA-1001",
      campaignName: "Cushion covers PLA",
      adId: "AG-11:BDCFDHT000000005",
      channelProductId: "BDCFDHT000000005",
      impressions: 4200,
      clicks: 61,
      spendPaise: 85_400,
      orders: 4,
      revenuePaise: 679_600,
    });
  });

  it("reads order reports with status, state and fees, and day-first dates", () => {
    const myntra = formatOf("myntra", "orders");
    const result = parseReport(myntra, { csv: sampleReport(myntra), period: NOVEMBER });
    if (result.kind !== "parsed" || result.report.kind !== "sales") throw new Error("expected sales rows");
    expect(result.report.rows.map((row) => [row.date, row.status, row.regionState])).toEqual([
      ["2026-11-02", "sold", "Karnataka"],
      ["2026-11-03", "sold", "Maharashtra"],
      ["2026-11-05", "cancelled", "Delhi"],
      ["2026-11-07", "returned", "Tamil Nadu"],
    ]);
    expect(result.report.rows[0]?.fees).toEqual({ commissionPaise: 16_980, fixedFeePaise: 0, shippingPaise: 6_500 });
    const instamart = formatOf("instamart", "sales_daily");
    const quick = parseReport(instamart, { csv: sampleReport(instamart), period: NOVEMBER });
    if (quick.kind !== "parsed" || quick.report.kind !== "sales") throw new Error("expected sales rows");
    expect(quick.report.rows[0]).toMatchObject({ date: "2026-11-01", qty: 2, totalPaise: 159_800, fees: null });
  });

  it("rejects a malformed report whole, naming each bad row and column", () => {
    const entry = formatOf("blinkit", "sales_daily");
    const csv = [
      "Date,Item ID,City,Quantity Sold,GMV",
      "2026-11-01,BLINKIT-DHT-00005,Delhi,2,1598.00",
      "2026-13-01,BLINKIT-DHT-00005,Delhi,two,1598",
      "2026-11-02,,Delhi,1,abc",
      "2026-12-03,BLINKIT-DHT-00005,Delhi,1,799",
      "2026-11-01,BLINKIT-DHT-00005,Delhi,1,799",
      "30-11-2026x,BLINKIT-DHT-00005,Delhi,1,799",
    ].join("\n");
    const result = rejections(parseReport(entry, { csv, period: NOVEMBER }));
    expect(result.rowsRead).toBe(6);
    expect(result.rowsRejected).toBe(4);
    expect(result.rejections).toEqual([
      {
        row: 3,
        reason: "Date is not a date such as 2026-11-30 or 30-11-2026; Quantity Sold is not a whole number",
      },
      { row: 4, reason: "Item ID is empty; GMV is not a rupee amount, such as 1499 or 1499.50" },
      { row: 5, reason: "date 2026-12-03 is outside the period 2026-11-01 to 2026-12-01" },
      { row: 7, reason: "Date is not a date such as 2026-11-30 or 30-11-2026" },
    ]);
  });

  it("reads grouped rupee amounts, and rejects stray commas and an unclosed quote", () => {
    const entry = formatOf("zepto", "sales_daily");
    const head = "Date,SKU Number,City,Units Sold,GMV";
    const grouped = parseReport(entry, { csv: `${head}\n2026-11-01,Z5,Pune,1,"1,23,456.50"\n`, period: NOVEMBER });
    if (grouped.kind !== "parsed") throw new Error("expected a parsed report");
    expect(grouped.report.rows[0]).toMatchObject({ totalPaise: 12_345_650 });
    expect(
      rejections(parseReport(entry, { csv: `${head}\n2026-11-01,Z5,Pune,1,"1,2"\n`, period: NOVEMBER })).rejections,
    ).toEqual([{ row: 2, reason: "GMV is not a rupee amount, such as 1499 or 1499.50" }]);
    expect(
      rejections(parseReport(entry, { csv: `${head}\n2026-11-01,"Z5,Pune,1,9\n`, period: NOVEMBER })).rejections,
    ).toEqual([{ row: 2, reason: "A quoted cell is never closed." }]);
  });

  it("keeps repeated store rows of daily sales but rejects a repeated order line", () => {
    const daily = formatOf("blinkit", "sales_daily");
    const twoStores = "Date,Item ID,City,Quantity Sold,GMV\n2026-11-01,B5,Delhi,2,1598\n2026-11-01,B5,Delhi,1,799\n";
    expect(parseReport(daily, { csv: twoStores, period: NOVEMBER }).kind).toBe("parsed");
    const myntra = formatOf("myntra", "orders");
    const header =
      "Order Release ID,Created On,Seller SKU Code,Quantity,Final Amount,Order Status,State,Commission,Logistics Fee";
    const line = "41,2026-11-02,M5,1,849,DELIVERED,Kerala,,";
    expect(
      rejections(parseReport(myntra, { csv: [header, line, line].join("\n"), period: NOVEMBER })).rejections,
    ).toEqual([{ row: 3, reason: "repeats row 2" }]);
  });

  it("rejects a file without the format's columns or without data rows", () => {
    const entry = formatOf("zepto", "sales_daily");
    expect(rejections(parseReport(entry, { csv: "Date,SKU Number\n2026-11-01,X\n", period: NOVEMBER }))).toEqual({
      kind: "rejected",
      rowsRead: 1,
      rowsRejected: 1,
      rejections: [{ row: 1, reason: "Missing columns: City, Units Sold, GMV" }],
    });
    expect(rejections(parseReport(entry, { csv: "Date,SKU Number\n", period: NOVEMBER })).rejections).toEqual([
      { row: 0, reason: "The file has no data rows under a header row." },
    ]);
  });

  it("keeps at most the stored number of rejections, each within the reason bound", () => {
    const entry = formatOf("nykaa", "orders");
    const header = "Order No,Order Date,SKU,Qty,Selling Price,Order Status,Shipping State,Commission";
    const bad = Array.from(
      { length: LIMITS.reportRejectedRows + 5 },
      (_, at) => `N${at},2026-11-02,S,1,9,${"x".repeat(300)},,0`,
    );
    const result = rejections(parseReport(entry, { csv: [header, ...bad].join("\n"), period: NOVEMBER }));
    expect(result.rowsRejected).toBe(LIMITS.reportRejectedRows + 5);
    expect(result.rejections).toHaveLength(LIMITS.reportRejectedRows);
    expect(Math.max(...result.rejections.map((entry) => entry.reason.length))).toBeLessThanOrEqual(
      LIMITS.reportRejectReasonChars,
    );
  });
});

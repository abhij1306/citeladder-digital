import { LIMITS, parseCsv, type CsvRecord, type MarketplaceChannel } from "@citeladder/core";
import { z } from "zod";

export type SaleStatus = "sold" | "cancelled" | "returned";

export type ReportFees = {
  readonly commissionPaise: number;
  readonly fixedFeePaise: number;
  readonly shippingPaise: number;
};

export type SaleFields = {
  readonly orderRef: string;
  readonly date: string;
  readonly channelProductId: string;
  readonly qty: number;
  readonly totalPaise: number;
  readonly regionState: string | null;
  readonly status: SaleStatus;
  readonly fees: ReportFees | null;
};

export type AdFields = {
  readonly date: string;
  readonly campaignId: string;
  readonly campaignName: string;
  readonly adId: string;
  readonly channelProductId: string;
  readonly impressions: number;
  readonly clicks: number;
  readonly spendPaise: number;
  readonly orders: number;
  readonly revenuePaise: number;
};

export type SalesReportRow = SaleFields & { readonly row: number };
export type AdsReportRow = AdFields & { readonly row: number };

export type ReportRows =
  | { readonly kind: "sales"; readonly rows: readonly SalesReportRow[] }
  | { readonly kind: "ads"; readonly platform: "flipkart_ads"; readonly rows: readonly AdsReportRow[] };

export type ReportRejection = { readonly row: number; readonly reason: string };

export type ReportParse =
  | { readonly kind: "parsed"; readonly rowsRead: number; readonly report: ReportRows }
  | {
      readonly kind: "rejected";
      readonly rowsRead: number;
      readonly rowsRejected: number;
      readonly rejections: readonly ReportRejection[];
    };

export type ReportPeriod = { readonly from: string; readonly to: string };

type Parsed<T> = { readonly success: true; readonly data: T } | { readonly success: false; readonly error: z.ZodError };

type FormatBase = {
  readonly channel: MarketplaceChannel;
  readonly reportType: string;
  readonly columns: readonly string[];
  readonly repeats: "reject" | "keep";
};

export type ReportFormat =
  | (FormatBase & { readonly kind: "sales"; readonly parse: (cells: Record<string, string>) => Parsed<SaleFields> })
  | (FormatBase & { readonly kind: "ads"; readonly parse: (cells: Record<string, string>) => Parsed<AdFields> });

const RUPEES = /^(?:\d+|\d{1,3}(?:,\d{2,3})+)(?:\.\d{1,2})?$/;
const DAY_FIRST = /^(\d{2})([-/])(\d{2})\2(\d{4})(?:[ T][\d:.]+)?$/;
const YEAR_FIRST = /^(\d{4})-(\d{2})-(\d{2})(?:[ T][\d:.]+)?$/;
const PAISE_PER_RUPEE = 100;

const id = z
  .string()
  .trim()
  .min(1, "is empty")
  .refine((value) => Buffer.byteLength(value) <= LIMITS.externalIdBytes, "is too long");

const optionalId = z
  .string()
  .trim()
  .refine((value) => Buffer.byteLength(value) <= LIMITS.externalIdBytes, "is too long")
  .transform((value) => (value === "" ? null : value));

const count = z
  .string()
  .trim()
  .regex(/^\d{1,9}$/, "is not a whole number")
  .transform(Number);

const units = count.refine((value) => value > 0, "must be at least 1");

export const rupees = z
  .string()
  .transform((value) => value.replaceAll(/[₹\s]/g, ""))
  .refine((value) => RUPEES.test(value), "is not a rupee amount, such as 1499 or 1499.50")
  .transform((value) => Math.round(Number(value.replaceAll(",", "")) * PAISE_PER_RUPEE))
  .refine((value) => Number.isSafeInteger(value), "is too large");

const fee = z
  .string()
  .transform((value) => (value.trim() === "" ? "0" : value))
  .pipe(rupees);

export const reportDay = z
  .string()
  .trim()
  .transform((value) => {
    const dayFirst = DAY_FIRST.exec(value);
    if (dayFirst !== null) return `${dayFirst[4]}-${dayFirst[3]}-${dayFirst[1]}`;
    const yearFirst = YEAR_FIRST.exec(value);
    return yearFirst === null ? value : `${yearFirst[1]}-${yearFirst[2]}-${yearFirst[3]}`;
  })
  .pipe(z.iso.date({ error: "is not a date such as 2026-11-30 or 30-11-2026" }));

const SALE_STATUSES: ReadonlyMap<string, SaleStatus> = new Map([
  ["DELIVERED", "sold"],
  ["SHIPPED", "sold"],
  ["PACKED", "sold"],
  ["CONFIRMED", "sold"],
  ["COMPLETE", "sold"],
  ["COMPLETED", "sold"],
  ["CANCELLED", "cancelled"],
  ["CANCELED", "cancelled"],
  ["RETURNED", "returned"],
  ["RTO", "returned"],
]);

const saleStatus = z.string().transform((value, ctx) => {
  const status = SALE_STATUSES.get(value.trim().toUpperCase());
  if (status === undefined) {
    ctx.addIssue({ code: "custom", message: `"${value.trim().slice(0, 40)}" is not a known order status` });
    return z.NEVER;
  }
  return status;
});

function format<S extends z.ZodRawShape, T>(cells: S, toRow: (row: z.output<z.ZodObject<S>>) => T) {
  const schema = z.object(cells).transform(toRow);
  return { columns: Object.keys(cells), parse: (record: Record<string, string>) => schema.safeParse(record) };
}

function dailySales(
  channel: MarketplaceChannel,
  names: { readonly date: string; readonly sku: string; readonly city: string; readonly units: string },
): ReportFormat {
  return {
    kind: "sales",
    channel,
    reportType: "sales_daily",
    repeats: "keep",
    ...format(
      { [names.date]: reportDay, [names.sku]: id, [names.city]: optionalId, [names.units]: units, GMV: rupees },
      (row): SaleFields => {
        const date = String(row[names.date]);
        const sku = String(row[names.sku]);
        return {
          orderRef: `${date}|${sku}|${String(row[names.city] ?? "")}`,
          date,
          channelProductId: sku,
          qty: Number(row[names.units]),
          totalPaise: Number(row["GMV"]),
          regionState: null,
          status: "sold",
          fees: null,
        };
      },
    ),
  };
}

export const REPORT_FORMATS: readonly ReportFormat[] = [
  {
    kind: "ads",
    channel: "flipkart",
    reportType: "ads_fsn_daily",
    repeats: "reject",
    ...format(
      {
        Date: reportDay,
        "Campaign ID": id,
        "Campaign Name": id,
        "Ad Group ID": id,
        "FSN ID": id,
        Views: count,
        Clicks: count,
        "Ad Spend": rupees,
        "Direct Units": count,
        "Indirect Units": count,
        "Direct Revenue": rupees,
        "Indirect Revenue": rupees,
      },
      (row): AdFields => ({
        date: row.Date,
        campaignId: row["Campaign ID"],
        campaignName: row["Campaign Name"],
        adId: `${row["Ad Group ID"]}:${row["FSN ID"]}`,
        channelProductId: row["FSN ID"],
        impressions: row.Views,
        clicks: row.Clicks,
        spendPaise: row["Ad Spend"],
        orders: row["Direct Units"] + row["Indirect Units"],
        revenuePaise: row["Direct Revenue"] + row["Indirect Revenue"],
      }),
    ),
  },
  dailySales("blinkit", { date: "Date", sku: "Item ID", city: "City", units: "Quantity Sold" }),
  dailySales("zepto", { date: "Date", sku: "SKU Number", city: "City", units: "Units Sold" }),
  dailySales("instamart", { date: "Ordered Date", sku: "Item Code", city: "City", units: "Units Sold" }),
  {
    kind: "sales",
    channel: "myntra",
    reportType: "orders",
    repeats: "reject",
    ...format(
      {
        "Order Release ID": id,
        "Created On": reportDay,
        "Seller SKU Code": id,
        Quantity: units,
        "Final Amount": rupees,
        "Order Status": saleStatus,
        State: optionalId,
        Commission: fee,
        "Logistics Fee": fee,
      },
      (row): SaleFields => ({
        orderRef: row["Order Release ID"],
        date: row["Created On"],
        channelProductId: row["Seller SKU Code"],
        qty: row.Quantity,
        totalPaise: row["Final Amount"],
        regionState: row.State,
        status: row["Order Status"],
        fees: { commissionPaise: row.Commission, fixedFeePaise: 0, shippingPaise: row["Logistics Fee"] },
      }),
    ),
  },
  {
    kind: "sales",
    channel: "nykaa",
    reportType: "orders",
    repeats: "reject",
    ...format(
      {
        "Order No": id,
        "Order Date": reportDay,
        SKU: id,
        Qty: units,
        "Selling Price": rupees,
        "Order Status": saleStatus,
        "Shipping State": optionalId,
        Commission: fee,
      },
      (row): SaleFields => ({
        orderRef: `${row["Order No"]}|${row.SKU}`,
        date: row["Order Date"],
        channelProductId: row.SKU,
        qty: row.Qty,
        totalPaise: row["Selling Price"],
        regionState: row["Shipping State"],
        status: row["Order Status"],
        fees: { commissionPaise: row.Commission, fixedFeePaise: 0, shippingPaise: 0 },
      }),
    ),
  },
];

export function reportFormat(channel: string, reportType: string): ReportFormat | null {
  return REPORT_FORMATS.find((entry) => entry.channel === channel && entry.reportType === reportType) ?? null;
}

export function boundedReason(reason: string): string {
  return reason.length <= LIMITS.reportRejectReasonChars
    ? reason
    : `${reason.slice(0, LIMITS.reportRejectReasonChars - 1)}…`;
}

function rejected(
  rowsRead: number,
  rejections: readonly ReportRejection[],
  scope: "file" | "rows" = "rows",
): ReportParse {
  return {
    kind: "rejected",
    rowsRead,
    rowsRejected: scope === "file" ? rowsRead : new Set(rejections.map((entry) => entry.row)).size,
    rejections: rejections
      .slice(0, LIMITS.reportRejectedRows)
      .map((entry) => ({ row: entry.row, reason: boundedReason(entry.reason) })),
  };
}

function issuesOf(error: z.ZodError): string {
  return error.issues
    .map((issue) => `${issue.path.length === 0 ? "row" : String(issue.path[0])} ${issue.message}`)
    .join("; ");
}

type RowCheck = { readonly row: number; readonly date: string; readonly key: string };

function rowProblem(check: RowCheck, input: { readonly period: ReportPeriod; readonly seen: Map<string, number> }) {
  if (check.date < input.period.from || check.date >= input.period.to) {
    return `date ${check.date} is outside the period ${input.period.from} to ${input.period.to}`;
  }
  const first = input.seen.get(check.key);
  if (first !== undefined) return `repeats row ${first}`;
  input.seen.set(check.key, check.row);
  return null;
}

function cellsOf(record: CsvRecord, columnAt: ReadonlyMap<string, number>): Record<string, string> {
  return Object.fromEntries([...columnAt].map(([name, at]) => [name, record.cells[at] ?? ""]));
}

type RowOutcome<T> =
  { readonly kind: "row"; readonly value: T } | { readonly kind: "problem"; readonly reason: string };

function parseRows<T extends { readonly date: string }>(
  records: readonly CsvRecord[],
  input: {
    readonly columnAt: ReadonlyMap<string, number>;
    readonly parse: (cells: Record<string, string>) => Parsed<T>;
    readonly keyOf: (value: T) => string;
    readonly repeats: ReportFormat["repeats"];
    readonly period: ReportPeriod;
  },
): { readonly rows: (T & { readonly row: number })[]; readonly rejections: ReportRejection[] } {
  const seen = new Map<string, number>();
  const rows: (T & { readonly row: number })[] = [];
  const rejections: ReportRejection[] = [];
  for (const record of records) {
    const parsed = input.parse(cellsOf(record, input.columnAt));
    const outcome: RowOutcome<T> = parsed.success
      ? { kind: "row", value: parsed.data }
      : { kind: "problem", reason: issuesOf(parsed.error) };
    if (outcome.kind === "problem") {
      rejections.push({ row: record.row, reason: outcome.reason });
      continue;
    }
    const problem = rowProblem(
      {
        row: record.row,
        date: outcome.value.date,
        key: input.repeats === "keep" ? `row ${record.row}` : input.keyOf(outcome.value),
      },
      { period: input.period, seen },
    );
    if (problem === null) rows.push({ ...outcome.value, row: record.row });
    else rejections.push({ row: record.row, reason: problem });
  }
  return { rows, rejections };
}

export function parseReport(
  entry: ReportFormat,
  input: { readonly csv: string; readonly period: ReportPeriod },
): ReportParse {
  const csv = parseCsv(input.csv);
  if (csv.kind === "unterminated") {
    return rejected(0, [{ row: csv.row, reason: "A quoted cell is never closed." }], "file");
  }
  const [head, ...records] = csv.records;
  if (head === undefined || records.length === 0) {
    return rejected(0, [{ row: 0, reason: "The file has no data rows under a header row." }], "file");
  }
  if (records.length > LIMITS.reportRows) {
    return rejected(
      records.length,
      [{ row: 0, reason: `The file has ${records.length} rows; upload at most ${LIMITS.reportRows}.` }],
      "file",
    );
  }
  const header = head.cells.map((name) => name.trim().toLowerCase());
  const columnAt = new Map(entry.columns.map((name) => [name, header.indexOf(name.toLowerCase())]));
  const missing = [...columnAt].filter(([, at]) => at === -1).map(([name]) => name);
  if (missing.length > 0) {
    return rejected(records.length, [{ row: head.row, reason: `Missing columns: ${missing.join(", ")}` }], "file");
  }
  return parseFormatRows(entry, { records, columnAt, period: input.period });
}

function parseFormatRows(
  entry: ReportFormat,
  input: {
    readonly records: readonly CsvRecord[];
    readonly columnAt: ReadonlyMap<string, number>;
    readonly period: ReportPeriod;
  },
): ReportParse {
  const rowsRead = input.records.length;
  switch (entry.kind) {
    case "sales": {
      const result = parseRows(input.records, {
        ...input,
        parse: entry.parse,
        repeats: entry.repeats,
        keyOf: (row) => row.orderRef,
      });
      if (result.rejections.length > 0) return rejected(rowsRead, result.rejections);
      return { kind: "parsed", rowsRead, report: { kind: "sales", rows: result.rows } };
    }
    case "ads": {
      const result = parseRows(input.records, {
        ...input,
        parse: entry.parse,
        repeats: entry.repeats,
        keyOf: (row) => `${row.campaignId}|${row.adId}|${row.date}`,
      });
      if (result.rejections.length > 0) return rejected(rowsRead, result.rejections);
      return { kind: "parsed", rowsRead, report: { kind: "ads", platform: "flipkart_ads", rows: result.rows } };
    }
    default: {
      const unreachable: never = entry;
      return unreachable;
    }
  }
}

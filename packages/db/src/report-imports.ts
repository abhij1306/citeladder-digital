import { createHash } from "node:crypto";
import {
  addDays,
  DEFAULT_CURRENCY,
  LIMITS,
  MARKETPLACE_CHANNELS,
  localDateSchema,
  zonedMidnight,
  type MarketplaceChannel,
} from "@citeladder/core";
import { and, eq, gte, inArray, isNotNull, lt, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { cleanTablesFor } from "./clean.ts";
import type { CleanTables } from "./clean-schema.ts";
import type { Database } from "./connection.ts";
import {
  parseReport,
  reportFormat,
  type AdsReportRow,
  type ReportParse,
  type ReportPeriod,
  type ReportRejection,
  type SalesReportRow,
} from "./report-formats.ts";
import { clients } from "./schema.ts";

export const reportUploadSchema = z
  .object({
    channel: z.enum(MARKETPLACE_CHANNELS),
    reportType: z.string().trim().min(1).max(LIMITS.externalIdBytes),
    periodFrom: localDateSchema,
    periodTo: localDateSchema,
    csv: z
      .string()
      .min(1)
      .refine((csv) => Buffer.byteLength(csv) <= LIMITS.reportFileBytes, "is larger than the upload limit"),
  })
  .refine((upload) => upload.periodTo > upload.periodFrom, { message: "periodTo must be after periodFrom" })
  .refine((upload) => addDays(upload.periodFrom, LIMITS.periodDaysMax) >= upload.periodTo, {
    message: "the period is longer than the longest allowed period",
  });

export type ReportUpload = z.infer<typeof reportUploadSchema> & {
  readonly clientId: string;
  readonly uploadedBy: string;
};

export type ReportImportResult =
  | { readonly kind: "imported"; readonly importId: string; readonly rowsRead: number; readonly replaced: boolean }
  | {
      readonly kind: "rejected";
      readonly importId: string;
      readonly rowsRead: number;
      readonly rowsRejected: number;
      readonly rejections: readonly ReportRejection[];
    };

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
type Writer = Pick<Database, "insert">;

type ImportScope = {
  readonly clientId: string;
  readonly channel: MarketplaceChannel;
  readonly reportType: string;
  readonly period: ReportPeriod;
  readonly uploadedBy: string;
};

const INSERT_BATCH = 1_000;

function chunks<T>(rows: readonly T[]): T[][] {
  return Array.from({ length: Math.ceil(rows.length / INSERT_BATCH) }, (_, at) =>
    rows.slice(at * INSERT_BATCH, (at + 1) * INSERT_BATCH),
  );
}

function inBatches<T>(rows: readonly T[], write: (batch: T[]) => Promise<unknown>): Promise<void> {
  return chunks(rows).reduce<Promise<void>>(
    (previous, batch) =>
      previous.then(async () => {
        await write(batch);
      }),
    Promise.resolve(),
  );
}

async function recordRejected(
  db: Writer,
  scope: ImportScope,
  parse: Extract<ReportParse, { kind: "rejected" }>,
): Promise<ReportImportResult> {
  const tables = cleanTablesFor(scope.clientId);
  const [row] = await db
    .insert(tables.reportImports)
    .values({
      channel: scope.channel,
      reportType: scope.reportType,
      periodFrom: scope.period.from,
      periodTo: scope.period.to,
      state: "rejected",
      rowsRead: parse.rowsRead,
      rowsRejected: parse.rowsRejected,
      rejections: parse.rejections,
      uploadedBy: scope.uploadedBy,
    })
    .returning({ importId: tables.reportImports.importId });
  if (row === undefined) throw new Error("report import row was not written");
  return {
    kind: "rejected",
    importId: row.importId,
    rowsRead: parse.rowsRead,
    rowsRejected: parse.rowsRejected,
    rejections: parse.rejections,
  };
}

function fileRejection(reason: string, rowsRead = 0): Extract<ReportParse, { kind: "rejected" }> {
  return { kind: "rejected", rowsRead, rowsRejected: rowsRead, rejections: [{ row: 0, reason }] };
}

async function clientTimeZone(db: Pick<Database, "select">, clientId: string): Promise<string> {
  const [row] = await db.select({ timezone: clients.timezone }).from(clients).where(eq(clients.id, clientId));
  if (row === undefined) throw new Error(`unknown client ${clientId}`);
  return row.timezone;
}

async function productIds(
  tx: Tx,
  input: { readonly tables: CleanTables; readonly channel: MarketplaceChannel; readonly ids: readonly string[] },
): Promise<ReadonlyMap<string, string>> {
  const map = input.tables.productChannelMap;
  const unique = [...new Set(input.ids)];
  await inBatches(unique, (batch) =>
    tx
      .insert(map)
      .values(
        batch.map((id) => ({
          channel: input.channel,
          channelProductId: id,
          productId: null,
          matchStatus: "unmatched" as const,
        })),
      )
      .onConflictDoNothing(),
  );
  const rows = await tx
    .select({ channelProductId: map.channelProductId, productId: map.productId })
    .from(map)
    .where(and(eq(map.channel, input.channel), isNotNull(map.productId), inArray(map.channelProductId, unique)));
  return new Map(rows.flatMap((row) => (row.productId === null ? [] : [[row.channelProductId, row.productId]])));
}

function unitPricePaise(row: SalesReportRow): number {
  return Math.ceil(row.totalPaise / row.qty);
}

function orderIdOf(scope: ImportScope, row: SalesReportRow): string {
  const digest = createHash("sha256")
    .update(`${scope.reportType}|${row.row}|${row.orderRef}`)
    .digest("hex")
    .slice(0, 32);
  return `rpt-${scope.channel}-${digest}`;
}

async function replaceSales(
  tx: Tx,
  input: { readonly scope: ImportScope; readonly rows: readonly SalesReportRow[]; readonly timeZone: string },
): Promise<void> {
  const { scope, rows, timeZone } = input;
  const tables = cleanTablesFor(scope.clientId);
  const { orders, orderLines, marketplaceFees } = tables;
  const doomed = tx
    .select({ orderId: orders.orderId })
    .from(orders)
    .where(
      and(
        eq(orders.channel, scope.channel),
        gte(orders.createdAt, zonedMidnight(scope.period.from, timeZone)),
        lt(orders.createdAt, zonedMidnight(scope.period.to, timeZone)),
      ),
    );
  await tx.delete(marketplaceFees).where(inArray(marketplaceFees.orderId, doomed));
  await tx.delete(orderLines).where(inArray(orderLines.orderId, doomed));
  await tx.delete(orders).where(inArray(orders.orderId, doomed));
  const products = await productIds(tx, {
    tables,
    channel: scope.channel,
    ids: rows.map((row) => row.channelProductId),
  });
  const written = rows.map((row) => ({
    row,
    orderId: orderIdOf(scope, row),
    at: zonedMidnight(row.date, timeZone),
  }));
  await inBatches(written, (batch) =>
    tx.insert(orders).values(
      batch.map(({ row, orderId, at }) => ({
        orderId,
        createdAt: at,
        totalPaise: row.totalPaise,
        discountPaise: unitPricePaise(row) * row.qty - row.totalPaise,
        currency: DEFAULT_CURRENCY,
        financialStatus: row.status === "returned" ? "refunded" : "paid",
        cancelledAt: row.status === "cancelled" ? at : null,
        channel: scope.channel,
        regionState: row.regionState,
      })),
    ),
  );
  await inBatches(written, (batch) =>
    tx.insert(orderLines).values(
      batch.map(({ row, orderId }) => ({
        orderId,
        lineNo: 1,
        productId: products.get(row.channelProductId) ?? row.channelProductId,
        qty: row.qty,
        pricePaise: unitPricePaise(row),
        refundedQty: row.status === "returned" ? row.qty : 0,
      })),
    ),
  );
  const fees = written.flatMap(({ row, orderId, at }) => (row.fees === null ? [] : [{ orderId, at, fees: row.fees }]));
  await inBatches(fees, (batch) =>
    tx.insert(marketplaceFees).values(
      batch.map(({ orderId, at, fees: fee }) => ({
        feeId: `${orderId}:1`,
        channel: scope.channel,
        orderId,
        lineNo: 1,
        postedAt: at,
        ...fee,
      })),
    ),
  );
}

async function replaceAds(
  tx: Tx,
  input: { readonly scope: ImportScope; readonly rows: readonly AdsReportRow[]; readonly platform: "flipkart_ads" },
): Promise<void> {
  const { scope, rows, platform } = input;
  const tables = cleanTablesFor(scope.clientId);
  const { adDaily, campaigns } = tables;
  await tx
    .delete(adDaily)
    .where(
      and(eq(adDaily.platform, platform), gte(adDaily.date, scope.period.from), lt(adDaily.date, scope.period.to)),
    );
  const names = new Map(rows.map((row) => [row.campaignId, row.campaignName]));
  await inBatches([...names], (batch) =>
    tx
      .insert(campaigns)
      .values(batch.map(([campaignId, name]) => ({ platform, campaignId, name, status: "unknown" })))
      .onConflictDoUpdate({ target: [campaigns.platform, campaigns.campaignId], set: { name: sql`excluded.name` } }),
  );
  const products = await productIds(tx, {
    tables,
    channel: scope.channel,
    ids: rows.map((row) => row.channelProductId),
  });
  await inBatches(rows, (batch) =>
    tx.insert(adDaily).values(
      batch.map((row) => ({
        platform,
        campaignId: row.campaignId,
        adId: row.adId,
        date: row.date,
        spendPaise: row.spendPaise,
        impressions: row.impressions,
        clicks: row.clicks,
        platformOrders: row.orders,
        platformRevenuePaise: row.revenuePaise,
        productId: products.get(row.channelProductId) ?? null,
      })),
    ),
  );
}

async function lockScope(tx: Tx, scope: ImportScope): Promise<void> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${["report", scope.clientId, scope.channel].join(":")}, 0))`,
  );
}

function overlapping(tx: Tx, scope: ImportScope) {
  const imports = cleanTablesFor(scope.clientId).reportImports;
  return tx
    .select({ importId: imports.importId, periodFrom: imports.periodFrom, periodTo: imports.periodTo })
    .from(imports)
    .where(
      and(
        eq(imports.channel, scope.channel),
        eq(imports.reportType, scope.reportType),
        eq(imports.state, "imported"),
        lt(imports.periodFrom, scope.period.to),
        sql`${imports.periodTo} > ${scope.period.from}`,
      ),
    );
}

async function writeImport(
  db: Database,
  input: { readonly scope: ImportScope; readonly parse: Extract<ReportParse, { kind: "parsed" }> },
): Promise<ReportImportResult> {
  const { scope, parse } = input;
  const timeZone = await clientTimeZone(db, scope.clientId);
  return db.transaction(async (tx) => {
    await lockScope(tx, scope);
    const overlaps = await overlapping(tx, scope);
    const other = overlaps.find((row) => row.periodFrom !== scope.period.from || row.periodTo !== scope.period.to);
    if (other !== undefined) {
      return recordRejected(
        tx,
        scope,
        fileRejection(
          `An import for ${other.periodFrom} to ${other.periodTo} overlaps this period; upload the same period to replace it.`,
          parse.rowsRead,
        ),
      );
    }
    const imports = cleanTablesFor(scope.clientId).reportImports;
    if (overlaps.length > 0) {
      await tx.delete(imports).where(
        and(
          eq(imports.state, "imported"),
          inArray(
            imports.importId,
            overlaps.map((row) => row.importId),
          ),
        ),
      );
    }
    const report = parse.report;
    switch (report.kind) {
      case "sales":
        await replaceSales(tx, { scope, rows: report.rows, timeZone });
        break;
      case "ads":
        await replaceAds(tx, { scope, rows: report.rows, platform: report.platform });
        break;
      default: {
        const unreachable: never = report;
        return unreachable;
      }
    }
    const [row] = await tx
      .insert(imports)
      .values({
        channel: scope.channel,
        reportType: scope.reportType,
        periodFrom: scope.period.from,
        periodTo: scope.period.to,
        state: "imported",
        rowsRead: parse.rowsRead,
        rowsRejected: 0,
        uploadedBy: scope.uploadedBy,
      })
      .returning({ importId: imports.importId });
    if (row === undefined) throw new Error("report import row was not written");
    return { kind: "imported", importId: row.importId, rowsRead: parse.rowsRead, replaced: overlaps.length > 0 };
  });
}

export async function importReport(db: Database, input: ReportUpload): Promise<ReportImportResult> {
  const upload = { ...input, ...reportUploadSchema.parse(input) };
  const scope: ImportScope = {
    clientId: upload.clientId,
    channel: upload.channel,
    reportType: upload.reportType,
    period: { from: upload.periodFrom, to: upload.periodTo },
    uploadedBy: upload.uploadedBy,
  };
  const entry = reportFormat(upload.channel, upload.reportType);
  if (entry === null) {
    return recordRejected(
      db,
      scope,
      fileRejection(`No parser for ${upload.channel} reports of type ${upload.reportType}.`),
    );
  }
  const parse = parseReport(entry, { csv: upload.csv, period: scope.period });
  if (parse.kind === "rejected") return recordRejected(db, scope, parse);
  return writeImport(db, { scope, parse });
}

export async function newestReportDay(
  db: Database,
  input: { readonly clientId: string; readonly channel: MarketplaceChannel },
): Promise<string | null> {
  const imports = cleanTablesFor(input.clientId).reportImports;
  const [row] = await db
    .select({ newest: sql<string | null>`(max(${imports.periodTo}) - 1)::text` })
    .from(imports)
    .where(and(eq(imports.channel, input.channel), eq(imports.state, "imported"), ne(imports.rowsRead, 0)));
  return z
    .string()
    .nullable()
    .parse(row?.newest ?? null);
}

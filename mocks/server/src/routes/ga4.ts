import { Hono } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { z } from "zod";
import type { MockDataset } from "../dataset.ts";
import { hasBearer, isoDay, localDay, readParams, shiftDays, sumBy, type Platform } from "../platform.ts";
import type { MockStore } from "../store.ts";

type Daily = MockDataset["ga4"]["daily"][number];

const STATUS_NAMES = new Map<number, string>([
  [400, "INVALID_ARGUMENT"],
  [401, "UNAUTHENTICATED"],
  [403, "PERMISSION_DENIED"],
  [429, "RESOURCE_EXHAUSTED"],
  [500, "INTERNAL"],
  [503, "UNAVAILABLE"],
]);

function ga4Error(status: ContentfulStatusCode, message: string) {
  return { error: { code: status, message, status: STATUS_NAMES.get(status) ?? "UNKNOWN" } };
}

export const ga4Platform: Platform = { prefix: "/ga4", authorized: hasBearer, error: ga4Error };

const DIMENSIONS = new Map<string, (row: Daily) => string>([
  ["date", (row) => row.date.replaceAll("-", "")],
  ["sessionSource", (row) => row.sessionSource],
  ["sessionMedium", (row) => row.sessionMedium],
  ["sessionSourceMedium", (row) => `${row.sessionSource} / ${row.sessionMedium}`],
  ["landingPage", (row) => row.landingPage],
]);

const METRICS = new Map<string, (row: Daily) => number>([
  ["sessions", (row) => row.sessions],
  ["ecommercePurchases", (row) => row.ecommercePurchases],
]);

const DEFAULT_LIMIT = 10_000;

const dateText = z.string().regex(/^(\d{4}-\d{2}-\d{2}|today|yesterday|\d{1,4}daysAgo)$/);

const reportBody = z.object({
  dateRanges: z.array(z.object({ startDate: dateText, endDate: dateText })).length(1),
  dimensions: z.array(z.object({ name: z.string() })).default([]),
  metrics: z.array(z.object({ name: z.string() })).min(1),
  limit: z.coerce.number().int().positive().default(DEFAULT_LIMIT),
  offset: z.coerce.number().int().nonnegative().default(0),
  orderBys: z
    .array(z.object({ metric: z.object({ metricName: z.string() }), desc: z.boolean().default(false) }))
    .default([]),
});

function readerOf<T>(
  name: string,
  table: ReadonlyMap<string, T>,
): readonly { readonly name: string; readonly read: T }[] {
  const read = table.get(name);
  return read === undefined ? [] : [{ name, read }];
}

function resolveDate(text: string, now: Date): string {
  if (text === "today") return isoDay(now);
  if (text === "yesterday") return isoDay(shiftDays(now, -1));
  const ago = /^(\d+)daysAgo$/.exec(text);
  return ago?.[1] === undefined ? text : isoDay(shiftDays(now, -Number(ago[1])));
}

export function ga4Routes(store: MockStore) {
  const app = new Hono();

  app.post("/:version/properties/:target", async (c) => {
    const target = /^(\d+):runReport$/.exec(c.req.param("target"));
    const property = target?.[1];
    if (c.req.param("version") !== "v1beta" || property === undefined) {
      return c.json(ga4Error(404, `Method not found: ${c.req.path}`), 404);
    }
    const data = store.state().data;
    if (property !== data.accounts.ga4PropertyId) {
      return c.json(ga4Error(403, "User does not have sufficient permissions for this property."), 403);
    }
    const parsed = reportBody.safeParse(await readParams(c));
    if (!parsed.success) return c.json(ga4Error(400, "Invalid report request"), 400);
    const request = parsed.data;
    const unknown =
      request.dimensions.find((entry) => !DIMENSIONS.has(entry.name)) ??
      request.metrics.find((entry) => !METRICS.has(entry.name));
    if (unknown !== undefined) {
      return c.json(ga4Error(400, `Field ${unknown.name} is not a valid dimension or metric.`), 400);
    }
    const dimensions = request.dimensions.flatMap((entry) => readerOf(entry.name, DIMENSIONS));
    const metrics = request.metrics.flatMap((entry) => readerOf(entry.name, METRICS));
    const range = request.dateRanges[0] ?? { startDate: "", endDate: "" };
    const today = localDay(store.now(), data.timeZone);
    const since = resolveDate(range.startDate, today);
    const until = resolveDate(range.endDate, today);
    const groups = new Map<string, { readonly keys: readonly string[]; readonly rows: Daily[] }>();
    for (const row of data.ga4.daily.filter((entry) => entry.date >= since && entry.date <= until)) {
      const keys = dimensions.map((dimension) => dimension.read(row));
      const id = JSON.stringify(keys);
      const group = groups.get(id) ?? { keys, rows: [] };
      group.rows.push(row);
      groups.set(id, group);
    }
    const byKeys = [...groups.entries()].toSorted(([a], [b]) => a.localeCompare(b)).map(([, group]) => group);
    const orders = request.orderBys.flatMap((order) => {
      const metric = METRICS.get(order.metric.metricName);
      return metric === undefined ? [] : [{ metric, direction: order.desc ? -1 : 1 }];
    });
    const ordered = byKeys.toSorted((a, b) => {
      for (const { metric, direction } of orders) {
        const difference = sumBy(a.rows, metric) - sumBy(b.rows, metric);
        if (difference !== 0) return direction * difference;
      }
      return 0;
    });
    const rows = ordered.slice(request.offset, request.offset + request.limit).map((group) => ({
      dimensionValues: group.keys.map((value) => ({ value })),
      metricValues: metrics.map((metric) => ({ value: String(sumBy(group.rows, metric.read)) })),
    }));
    return c.json({
      dimensionHeaders: dimensions.map((dimension) => ({ name: dimension.name })),
      metricHeaders: metrics.map((metric) => ({ name: metric.name, type: "TYPE_INTEGER" })),
      ...(rows.length === 0 ? {} : { rows }),
      ...(ordered.length === 0 ? {} : { rowCount: ordered.length }),
      metadata: { currencyCode: data.currency, timeZone: data.timeZone },
      kind: "analyticsData#runReport",
    });
  });

  return app;
}

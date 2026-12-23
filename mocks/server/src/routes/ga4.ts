import { createHash } from "node:crypto";
import { Hono } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { z } from "zod";
import type { MockDataset } from "../dataset.ts";
import { hasBearer, isoDay, localDay, readParams, shiftDays, sumBy, type Platform } from "../platform.ts";
import type { MockStore } from "../store.ts";

type Source = MockDataset["ga4"]["daily"][number];
type Daily = Source & { readonly device: string; readonly eventName: string | null };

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
  ["deviceCategory", (row) => row.device],
  ["eventName", (row) => row.eventName ?? "session_start"],
]);

const METRICS = new Map<string, (row: Daily) => number>([
  ["sessions", (row) => row.sessions],
  ["ecommercePurchases", (row) => row.ecommercePurchases],
]);

const DEFAULT_LIMIT = 10_000;

const DEVICES = [
  {
    device: "mobile",
    share: 0.72,
    purchases: 0.55,
    steps: { view_item: 0.6, add_to_cart: 0.115, begin_checkout: 0.062 },
  },
  {
    device: "desktop",
    share: 0.25,
    purchases: 0.42,
    steps: { view_item: 0.66, add_to_cart: 0.15, begin_checkout: 0.082 },
  },
  {
    device: "tablet",
    share: 0.03,
    purchases: 0.03,
    steps: { view_item: 0.6, add_to_cart: 0.12, begin_checkout: 0.065 },
  },
] as const;

function fraction(text: string): number {
  return createHash("sha256").update(text).digest().readUInt32BE(0) / 2 ** 32;
}

function dithered(value: number, seed: string): number {
  return Math.floor(value + fraction(seed));
}

function splitSessions(total: number, seed: string): number[] {
  const others = DEVICES.slice(1).map((entry) => dithered(total * entry.share, `${seed}|${entry.device}`));
  const kept = others.map((part, index) => Math.min(part, total - others.slice(0, index).reduce((a, b) => a + b, 0)));
  return [total - kept.reduce((a, b) => a + b, 0), ...kept];
}

function splitPurchases(total: number, seed: string): number[] {
  const draws = Array.from({ length: total }, (_, index) => fraction(`${seed}|purchase ${index}`));
  return DEVICES.map((entry, index) => {
    const from = DEVICES.slice(0, index).reduce((sum, earlier) => sum + earlier.purchases, 0);
    return draws.filter((draw) => draw >= from && draw < from + entry.purchases).length;
  });
}

function byDevice(row: Source): Daily[] {
  const seed = [row.date, row.landingPage, row.sessionSource, row.sessionMedium].join("|");
  const purchases = splitPurchases(row.ecommercePurchases, seed);
  const sessions = splitSessions(row.sessions - row.ecommercePurchases, seed);
  return DEVICES.map((entry, index) => ({
    ...row,
    device: entry.device,
    eventName: null,
    ecommercePurchases: purchases[index] ?? 0,
    sessions: (sessions[index] ?? 0) + (purchases[index] ?? 0),
  }));
}

function byEvent(row: Daily): Daily[] {
  const steps = DEVICES.find((entry) => entry.device === row.device)?.steps ?? DEVICES[0].steps;
  const seed = [row.date, row.landingPage, row.sessionSource, row.sessionMedium, row.device].join("|");
  const reached = (rate: number, atLeast: number, name: string) =>
    Math.min(row.sessions, Math.max(atLeast, dithered(row.sessions * rate, `${seed}|${name}`)));
  const checkout = reached(steps.begin_checkout, row.ecommercePurchases, "checkout");
  const cart = reached(steps.add_to_cart, checkout, "cart");
  const viewed = reached(steps.view_item, cart, "view");
  return [
    { ...row, eventName: "view_item", sessions: viewed },
    { ...row, eventName: "add_to_cart", sessions: cart },
    { ...row, eventName: "begin_checkout", sessions: checkout },
    { ...row, eventName: "purchase", sessions: row.ecommercePurchases },
  ].filter((entry) => entry.sessions > 0);
}

const dateText = z.string().regex(/^(\d{4}-\d{2}-\d{2}|today|yesterday|\d{1,4}daysAgo)$/);

const reportBody = z.object({
  dateRanges: z.array(z.object({ startDate: dateText, endDate: dateText })).length(1),
  dimensions: z.array(z.object({ name: z.string() })).default([]),
  metrics: z.array(z.object({ name: z.string() })).min(1),
  limit: z.coerce.number().int().positive().default(DEFAULT_LIMIT),
  offset: z.coerce.number().int().nonnegative().default(0),
  dimensionFilter: z
    .object({
      filter: z.object({
        fieldName: z.literal("eventName"),
        inListFilter: z.object({ values: z.array(z.string()).min(1) }),
      }),
    })
    .optional(),
  orderBys: z
    .array(
      z.union([
        z.object({ metric: z.object({ metricName: z.string() }), desc: z.boolean().default(false) }),
        z.object({ dimension: z.object({ dimensionName: z.string() }) }),
      ]),
    )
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
    const inWindow = data.ga4.daily.filter((entry) => entry.date >= since && entry.date <= until).flatMap(byDevice);
    const events = request.dimensionFilter?.filter.inListFilter.values;
    const wantsEvents = events !== undefined || request.dimensions.some((entry) => entry.name === "eventName");
    const counted = wantsEvents ? inWindow.flatMap(byEvent) : inWindow;
    for (const row of counted.filter((entry) => events === undefined || events.includes(entry.eventName ?? ""))) {
      const keys = dimensions.map((dimension) => dimension.read(row));
      const id = JSON.stringify(keys);
      const group = groups.get(id) ?? { keys, rows: [] };
      group.rows.push(row);
      groups.set(id, group);
    }
    const byKeys = [...groups.entries()].toSorted(([a], [b]) => a.localeCompare(b)).map(([, group]) => group);
    const orders = request.orderBys.flatMap((order) => {
      if ("dimension" in order) return [];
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

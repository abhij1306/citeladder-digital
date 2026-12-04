import { Hono } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { z } from "zod";
import type { MockDataset } from "../dataset.ts";
import { hasBearer, readParams, type Platform } from "../platform.ts";
import type { MockStore } from "../store.ts";

type Value = string | number;
type Row = Readonly<Record<string, Value>>;
type ErrorCode = Readonly<Record<string, string>>;

const FAILURE_TYPE = "type.googleapis.com/google.ads.googleads.v26.errors.GoogleAdsFailure";
const MICROS_PER_PAISE = 10_000;

const STATUS_NAMES = new Map<number, string>([
  [400, "INVALID_ARGUMENT"],
  [401, "UNAUTHENTICATED"],
  [403, "PERMISSION_DENIED"],
  [429, "RESOURCE_EXHAUSTED"],
  [500, "INTERNAL"],
  [503, "UNAVAILABLE"],
]);

function googleError(status: ContentfulStatusCode, message: string, errorCode: ErrorCode = {}) {
  return {
    error: {
      code: status,
      message,
      status: STATUS_NAMES.get(status) ?? "UNKNOWN",
      details: [{ "@type": FAILURE_TYPE, errors: [{ errorCode, message }] }],
    },
  };
}

export const googleAdsPlatform: Platform = {
  prefix: "/google-ads",
  authorized: (c) => hasBearer(c) && (c.req.header("developer-token") ?? "").length > 0,
  error: (status, message) => googleError(status, message),
};

const INT64_METRICS = new Set(["metrics.cost_micros", "metrics.impressions", "metrics.clicks"]);
const INT64_FIELDS = new Set([...INT64_METRICS, "campaign_budget.amount_micros"]);
const MEAN_METRICS = new Set(["metrics.search_budget_lost_impression_share"]);
const SUM_METRICS = new Set(["metrics.conversions", "metrics.conversions_value", ...INT64_METRICS]);

const RESOURCES = new Map<string, (data: MockDataset) => readonly Row[]>([
  ["campaign", campaignRows],
  ["ad_group_ad", adRows],
  ["search_term_view", searchTermRows],
]);

function base(data: MockDataset) {
  return { "customer.id": data.accounts.googleAdsCustomerId, "customer.currency_code": data.currency };
}

function campaignFields(data: MockDataset, campaignId: string): Row {
  const campaign = data.googleAds.campaigns.find((entry) => entry.id === campaignId);
  if (campaign === undefined) return { "campaign.id": campaignId };
  return {
    ...base(data),
    "campaign.resource_name": `customers/${data.accounts.googleAdsCustomerId}/campaigns/${campaign.id}`,
    "campaign.id": campaign.id,
    "campaign.name": campaign.name,
    "campaign.status": campaign.status,
    "campaign.advertising_channel_type": campaign.channelType,
    "campaign_budget.amount_micros": campaign.dailyBudgetPaise * MICROS_PER_PAISE,
  };
}

function adRows(data: MockDataset): readonly Row[] {
  const ads = new Map(data.googleAds.ads.map((ad) => [ad.id, ad]));
  return data.googleAds.adDaily.flatMap((daily) => {
    const ad = ads.get(daily.adId);
    if (ad === undefined) return [];
    return [
      {
        ...campaignFields(data, ad.campaignId),
        "ad_group.id": ad.adGroupId,
        "ad_group_ad.resource_name": `customers/${data.accounts.googleAdsCustomerId}/adGroupAds/${ad.adGroupId}~${ad.id}`,
        "ad_group_ad.status": ad.status,
        "ad_group_ad.ad.id": ad.id,
        "ad_group_ad.ad.name": ad.name,
        "segments.date": daily.date,
        "metrics.cost_micros": daily.spendPaise * MICROS_PER_PAISE,
        "metrics.impressions": daily.impressions,
        "metrics.clicks": daily.clicks,
        "metrics.conversions": daily.conversions,
        "metrics.conversions_value": daily.conversionsValuePaise / 100,
      },
    ];
  });
}

function campaignRows(data: MockDataset): readonly Row[] {
  const lostShare = new Map(
    data.googleAds.campaignDaily.map((entry) => [`${entry.campaignId}|${entry.date}`, entry.budgetLostImpressionShare]),
  );
  const rows = groupRows(adRows(data), ["campaign.id", "segments.date"]);
  return rows.map((row) => {
    const share = lostShare.get(`${row["campaign.id"]}|${row["segments.date"]}`);
    return {
      ...campaignFields(data, String(row["campaign.id"])),
      ...pickMetrics(row),
      "segments.date": String(row["segments.date"]),
      ...(share === undefined ? {} : { "metrics.search_budget_lost_impression_share": share }),
    };
  });
}

function searchTermRows(data: MockDataset): readonly Row[] {
  return data.googleAds.searchTerms.map((term) => ({
    ...campaignFields(data, term.campaignId),
    "ad_group.id": term.adGroupId,
    "search_term_view.resource_name": `customers/${data.accounts.googleAdsCustomerId}/searchTermViews/${term.campaignId}~${term.adGroupId}~${Buffer.from(term.searchTerm).toString("base64url")}`,
    "search_term_view.search_term": term.searchTerm,
    "search_term_view.status": term.status,
    "segments.date": term.date,
    "metrics.cost_micros": term.spendPaise * MICROS_PER_PAISE,
    "metrics.impressions": term.impressions,
    "metrics.clicks": term.clicks,
    "metrics.conversions": term.conversions,
  }));
}

function pickMetrics(row: Row): Row {
  return Object.fromEntries(Object.entries(row).filter(([key]) => key.startsWith("metrics.")));
}

function groupRows(rows: readonly Row[], keys: readonly string[]): readonly Row[] {
  const groups = new Map<string, Row[]>();
  for (const row of rows) {
    const key = keys.map((field) => String(row[field])).join("|");
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  return [...groups.values()].map((members) => {
    const fields = new Set(members.flatMap((member) => Object.keys(member)));
    const totals = [...fields].map((field): [string, Value] => {
      const present = members.map((member) => member[field]).filter((value) => value !== undefined);
      const total = present.reduce<number>((sum, entry) => sum + Number(entry), 0);
      if (SUM_METRICS.has(field)) return [field, total];
      if (MEAN_METRICS.has(field)) return [field, total / present.length];
      return [field, present[0] ?? ""];
    });
    return Object.fromEntries(totals);
  });
}

type Condition = { readonly field: string; readonly test: (value: Value | undefined) => boolean };

function compare(left: Value | undefined, right: string): number {
  if (left === undefined) return Number.NaN;
  const a = Number(left);
  const b = Number(right);
  if (Number.isFinite(a) && Number.isFinite(b) && right.trim() !== "") return a - b;
  return String(left).localeCompare(right);
}

type Unmask = (token: string) => string;

function literal(token: string, unmask: Unmask): string {
  return unmask(token).replace(/^'(.*)'$/, "$1");
}

const COMPARATORS = new Map<string, (order: number) => boolean>([
  ["=", (order) => order === 0],
  ["!=", (order) => order !== 0],
  [">=", (order) => order >= 0],
  ["<=", (order) => order <= 0],
  [">", (order) => order > 0],
  ["<", (order) => order < 0],
]);

function parseCondition(text: string, unmask: Unmask): Condition | undefined {
  const inList = /^([a-z_.]+)\s+IN\s+\(([^)]*)\)$/i.exec(text);
  if (inList?.[1] !== undefined && inList[2] !== undefined) {
    const options = inList[2].split(",").map((entry) => literal(entry.trim(), unmask));
    return { field: inList[1], test: (value) => options.some((option) => compare(value, option) === 0) };
  }
  const binary = /^([a-z_.]+)\s*(!=|>=|<=|=|>|<)\s*('[^']*'|-?\d+(?:\.\d+)?)$/i.exec(text);
  const comparator = COMPARATORS.get(binary?.[2] ?? "");
  if (binary?.[1] === undefined || binary[3] === undefined || comparator === undefined) return undefined;
  const right = literal(binary[3], unmask);
  return { field: binary[1], test: (value) => comparator(compare(value, right)) };
}

type Query = {
  readonly select: readonly string[];
  readonly from: string;
  readonly where: readonly Condition[];
  readonly orderBy: readonly { readonly field: string; readonly descending: boolean }[];
  readonly limit: number | undefined;
};

type Parsed = { readonly kind: "ok"; readonly query: Query } | { readonly kind: "error"; readonly message: string };

function parseQuery(text: string): Parsed {
  const literals: string[] = [];
  const masked = text.replace(/'[^']*'/g, (token) => `'#${literals.push(token) - 1}'`);
  const unmask: Unmask = (token) =>
    token.replace(/'#(\d+)'/g, (_match, index: string) => literals[Number(index)] ?? "");
  const parts = masked.trim().split(/\s+(FROM|WHERE|ORDER\s+BY|LIMIT)\s+/i);
  const head = /^SELECT\s+(.+)$/is.exec(parts[0] ?? "");
  const clauses = new Map<string, string>();
  for (let index = 1; index + 1 < parts.length; index += 2) {
    clauses.set((parts[index] ?? "").toUpperCase().replace(/\s+/g, " "), (parts[index + 1] ?? "").trim());
  }
  const from = clauses.get("FROM");
  if (head?.[1] === undefined || from === undefined)
    return { kind: "error", message: "Query must have SELECT and FROM" };
  const whereText = (clauses.get("WHERE") ?? "").replace(
    /([a-z_.]+)\s+BETWEEN\s+('[^']*')\s+AND\s+('[^']*')/gi,
    "$1 >= $2 AND $1 <= $3",
  );
  const conditions =
    whereText === "" ? [] : whereText.split(/\s+AND\s+/i).map((part) => parseCondition(part.trim(), unmask));
  const where = conditions.filter((condition): condition is Condition => condition !== undefined);
  if (where.length !== conditions.length) return { kind: "error", message: `Unsupported WHERE clause: ${whereText}` };
  const orderBy = (clauses.get("ORDER BY") ?? "")
    .split(",")
    .map((entry) => entry.trim().split(/\s+/))
    .filter(([field]) => field !== undefined && field !== "")
    .map(([field = "", direction = "ASC"]) => ({ field, descending: direction.toUpperCase() === "DESC" }));
  const limitText = clauses.get("LIMIT");
  if (limitText !== undefined && !/^[1-9]\d{0,8}$/.test(limitText)) {
    return { kind: "error", message: `Invalid LIMIT: ${limitText}` };
  }
  return {
    kind: "ok",
    query: {
      select: head[1].split(",").map((field) => field.trim()),
      from,
      where,
      orderBy,
      limit: limitText === undefined ? undefined : Number(limitText),
    },
  };
}

function camel(segment: string): string {
  return segment.replace(/_([a-z])/g, (_match, letter: string) => letter.toUpperCase());
}

function nest(row: Row, select: readonly string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const field of select) {
    const value = row[field];
    if (value === undefined) continue;
    const path = field.split(".").map(camel);
    const leaf = path.pop() ?? field;
    let node = out;
    for (const segment of path) {
      const child = node[segment];
      const next: Record<string, unknown> = typeof child === "object" && child !== null ? { ...child } : {};
      node[segment] = next;
      node = next;
    }
    node[leaf] = INT64_FIELDS.has(field) ? String(Math.round(Number(value))) : value;
  }
  return out;
}

function sortRows(rows: readonly Row[], orderBy: Query["orderBy"]): readonly Row[] {
  return rows.toSorted((a, b) => {
    for (const { field, descending } of orderBy) {
      const order = compare(a[field], String(b[field] ?? ""));
      if (order !== 0 && !Number.isNaN(order)) return descending ? -order : order;
    }
    return 0;
  });
}

type RunResult =
  | { readonly kind: "ok"; readonly body: Record<string, unknown> }
  | { readonly kind: "error"; readonly message: string; readonly code: ErrorCode };

function run(data: MockDataset, query: Query): RunResult {
  const build = RESOURCES.get(query.from);
  if (build === undefined) {
    return { kind: "error", message: `Unknown resource ${query.from}`, code: { queryError: "INVALID_RESOURCE_NAME" } };
  }
  const all = build(data);
  const known = new Set(all.flatMap((row) => Object.keys(row)));
  const fields = [
    ...query.select,
    ...query.where.map((condition) => condition.field),
    ...query.orderBy.map((order) => order.field),
  ];
  const unknown = fields.find((field) => all.length > 0 && !known.has(field));
  if (unknown !== undefined) {
    return { kind: "error", message: `Unrecognized field ${unknown}`, code: { queryError: "UNRECOGNIZED_FIELD" } };
  }
  const byDate = query.select.includes("segments.date");
  const early = query.where.filter((condition) => byDate || !condition.field.startsWith("metrics."));
  const late = query.where.filter((condition) => !early.includes(condition));
  const matches = (conditions: readonly Condition[]) => (row: Row) =>
    conditions.every((condition) => condition.test(row[condition.field]));
  const filtered = all.filter(matches(early));
  const grouped = byDate
    ? filtered
    : groupRows(
        filtered.map((row) => ({ ...row, "segments.date": "" })),
        query.select.filter((field) => !field.startsWith("metrics.")),
      ).filter(matches(late));
  const rows = sortRows(grouped, query.orderBy).slice(0, query.limit);
  return {
    kind: "ok",
    body: {
      ...(rows.length === 0 ? {} : { results: rows.map((row) => nest(row, query.select)) }),
      fieldMask: query.select.map((field) => field.split(".").map(camel).join(".")).join(","),
      requestId: "mock-request",
    },
  };
}

const searchBody = z.object({ query: z.string().min(1) });

export function googleAdsRoutes(store: MockStore) {
  const app = new Hono();

  app.post("/:version/customers/:customerId/:method", async (c) => {
    const method = c.req.param("method");
    if (method !== "googleAds:search" && method !== "googleAds:searchStream") {
      return c.json(googleError(404, `Method not found: ${method}`), 404);
    }
    const data = store.state().data;
    if (c.req.param("customerId") !== data.accounts.googleAdsCustomerId) {
      return c.json(
        googleError(403, "User doesn't have permission to access customer.", {
          authorizationError: "USER_PERMISSION_DENIED",
        }),
        403,
      );
    }
    const body = searchBody.safeParse(await readParams(c));
    const parsed = body.success ? parseQuery(body.data.query) : { kind: "error" as const, message: "Missing query" };
    if (parsed.kind === "error") return c.json(googleError(400, parsed.message, { queryError: "BAD_QUERY" }), 400);
    const result = run(data, parsed.query);
    if (result.kind === "error") return c.json(googleError(400, result.message, result.code), 400);
    return method === "googleAds:search" ? c.json(result.body) : c.json([result.body]);
  });

  return app;
}

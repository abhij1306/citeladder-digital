import { Hono, type Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { z } from "zod";
import type { MockDataset } from "../dataset.ts";
import {
  decodeCursor,
  encodeCursor,
  hasBearer,
  isoDay,
  jsonText,
  localDay,
  pick,
  readParams,
  rupees,
  shiftDays,
  sumBy,
  type Platform,
} from "../platform.ts";
import type { MockStore } from "../store.ts";

type Json = Record<string, unknown>;
type Meta = MockDataset["meta"];
type Insight = Meta["insights"][number];

const ERROR_CODES = new Map<number, { readonly type: string; readonly code: number }>([
  [401, { type: "OAuthException", code: 190 }],
  [429, { type: "OAuthException", code: 17 }],
  [500, { type: "FacebookApiException", code: 1 }],
  [503, { type: "FacebookApiException", code: 2 }],
]);

function metaError(status: ContentfulStatusCode, message: string) {
  const known = ERROR_CODES.get(status) ?? { type: "OAuthException", code: 100 };
  return { error: { message, type: known.type, code: known.code, fbtrace_id: "MockTraceId" } };
}

export const metaPlatform: Platform = {
  prefix: "/meta",
  authorized: (c) => hasBearer(c) || (c.req.query("access_token") ?? "").length > 0,
  error: metaError,
};

const PAGE_LIMIT = { fallback: 25, max: 500 } as const;
const LEVELS = ["account", "campaign", "adset", "ad"] as const;
type Level = (typeof LEVELS)[number];

const insightsQuery = z.object({
  level: z.enum(LEVELS).default("account"),
  time_increment: z.enum(["1", "all_days"]).default("all_days"),
  time_range: jsonText.pipe(z.object({ since: z.iso.date(), until: z.iso.date() })).optional(),
  date_preset: z
    .string()
    .regex(/^(last_\d{1,3}d|yesterday|today)$/)
    .default("last_30d"),
});

const updateBody = z
  .object({
    daily_budget: z.coerce.number().int().positive().optional(),
    status: z.enum(["ACTIVE", "PAUSED", "ARCHIVED", "DELETED"]).optional(),
    name: z.string().min(1).optional(),
  })
  .refine((change) => Object.values(change).some((value) => value !== undefined));

const pageLimit = z.coerce.number().int().min(1).max(PAGE_LIMIT.max).catch(PAGE_LIMIT.fallback);

const audienceBody = z.object({
  name: z.string().min(1),
  subtype: z.literal("CUSTOM"),
  description: z.string().default(""),
  customer_file_source: z.enum(["USER_PROVIDED_ONLY", "PARTNER_PROVIDED_ONLY", "BOTH_USER_AND_PARTNER_PROVIDED"]),
});

const usersBody = z.object({
  payload: z.union([jsonText, z.record(z.string(), z.unknown())]).pipe(
    z.object({
      schema: z.union([z.string(), z.array(z.string()).min(1)]),
      data: z.array(z.union([z.string(), z.array(z.string())])).min(1),
    }),
  ),
});

function metaTime(iso: string): string {
  return new Date(iso).toISOString().replace(/\.\d{3}Z$/, "+0000");
}

export function splitFields(text: string | undefined, fallback: readonly string[]): readonly string[] {
  if (text === undefined || text === "") return fallback;
  let depth = 0;
  let top = "";
  for (const char of text) {
    if (char === "{") depth += 1;
    if (depth === 0) top += char;
    if (char === "}") depth = Math.max(0, depth - 1);
  }
  return top
    .split(",")
    .map((field) => field.trim())
    .filter((field) => field !== "");
}

export function campaignJson(campaign: Meta["campaigns"][number], account: string): Json {
  return {
    id: campaign.id,
    account_id: account,
    name: campaign.name,
    objective: campaign.objective,
    status: campaign.status,
    effective_status: campaign.status,
    created_time: metaTime(campaign.createdTime),
    ...(campaign.dailyBudgetPaise === null ? {} : { daily_budget: String(campaign.dailyBudgetPaise) }),
  };
}

function adsetJson(adset: Meta["adsets"][number], account: string): Json {
  return {
    id: adset.id,
    account_id: account,
    campaign_id: adset.campaignId,
    name: adset.name,
    status: adset.status,
    effective_status: adset.status,
    optimization_goal: adset.optimizationGoal,
    ...(adset.dailyBudgetPaise === null ? {} : { daily_budget: String(adset.dailyBudgetPaise) }),
  };
}

export function adJson(ad: Meta["ads"][number], account: string): Json {
  return {
    id: ad.id,
    account_id: account,
    campaign_id: ad.campaignId,
    adset_id: ad.adsetId,
    name: ad.name,
    status: ad.status,
    effective_status: ad.status,
    created_time: metaTime(ad.createdTime),
    creative: { id: ad.creativeId },
  };
}

export function creativeJson(creative: Meta["creatives"][number]): Json {
  return {
    id: creative.id,
    name: creative.name,
    object_type: creative.objectType,
    title: creative.title,
    body: creative.body,
    thumbnail_url: creative.thumbnailUrl,
  };
}

function audienceJson(audience: Meta["customAudiences"][number], account: string): Json {
  return {
    id: audience.id,
    account_id: account,
    name: audience.name,
    description: audience.description,
    subtype: audience.subtype,
    approximate_count_lower_bound: audience.approximateCount,
    approximate_count_upper_bound: audience.approximateCount,
  };
}

function edgeRows(meta: Meta, edge: string, account: string): readonly Json[] | undefined {
  switch (edge) {
    case "campaigns":
      return meta.campaigns.map((entry) => campaignJson(entry, account));
    case "adsets":
      return meta.adsets.map((entry) => adsetJson(entry, account));
    case "ads":
      return meta.ads.map((entry) => adJson(entry, account));
    case "adcreatives":
      return meta.creatives.map(creativeJson);
    case "customaudiences":
      return meta.customAudiences.map((entry) => audienceJson(entry, account));
    default:
      return undefined;
  }
}

function nodeJson(meta: Meta, id: string, account: string): Json | undefined {
  const rows = ["campaigns", "adsets", "ads", "adcreatives", "customaudiences"].flatMap(
    (edge) => edgeRows(meta, edge, account) ?? [],
  );
  return rows.find((row) => row["id"] === id);
}

function window(query: z.infer<typeof insightsQuery>, now: Date): { readonly since: string; readonly until: string } {
  if (query.time_range !== undefined) return query.time_range;
  if (query.date_preset === "today") return { since: isoDay(now), until: isoDay(now) };
  const yesterday = isoDay(shiftDays(now, -1));
  if (query.date_preset === "yesterday") return { since: yesterday, until: yesterday };
  const days = Number(/\d+/.exec(query.date_preset)?.[0] ?? "30");
  return { since: isoDay(shiftDays(now, -days)), until: yesterday };
}

function levelKey(level: Level, ad: Meta["ads"][number]): string {
  switch (level) {
    case "account":
      return "account";
    case "campaign":
      return ad.campaignId;
    case "adset":
      return ad.adsetId;
    case "ad":
      return ad.id;
    default: {
      const unreachable: never = level;
      return unreachable;
    }
  }
}

function levelFields(level: Level, ad: Meta["ads"][number], meta: Meta): Json {
  const campaign = {
    campaign_id: ad.campaignId,
    campaign_name: meta.campaigns.find((c) => c.id === ad.campaignId)?.name,
  };
  const adset = { adset_id: ad.adsetId, adset_name: meta.adsets.find((s) => s.id === ad.adsetId)?.name };
  if (level === "campaign") return campaign;
  if (level === "adset") return { ...campaign, ...adset };
  if (level === "ad") return { ...campaign, ...adset, ad_id: ad.id, ad_name: ad.name };
  return {};
}

function insightJson(rows: readonly Insight[], range: { readonly since: string; readonly until: string }): Json {
  const impressions = sumBy(rows, (row) => row.impressions);
  const clicks = sumBy(rows, (row) => row.clicks);
  const purchases = sumBy(rows, (row) => row.purchases);
  const value = sumBy(rows, (row) => row.purchaseValuePaise);
  return {
    impressions: String(impressions),
    reach: String(sumBy(rows, (row) => row.reach)),
    clicks: String(clicks),
    spend: rupees(sumBy(rows, (row) => row.spendPaise)),
    ctr: impressions === 0 ? "0" : String((clicks / impressions) * 100),
    ...(purchases === 0 ? {} : { actions: [{ action_type: "purchase", value: String(purchases) }] }),
    ...(value === 0 ? {} : { action_values: [{ action_type: "purchase", value: rupees(value) }] }),
    date_start: range.since,
    date_stop: range.until,
  };
}

function insights(meta: Meta, query: z.infer<typeof insightsQuery>, now: Date): readonly Json[] {
  const range = window(query, now);
  const ads = new Map(meta.ads.map((ad) => [ad.id, ad]));
  const groups = new Map<string, { readonly fields: Json; readonly date: string; readonly rows: Insight[] }>();
  for (const row of meta.insights) {
    const ad = ads.get(row.adId);
    if (ad === undefined || row.date < range.since || row.date > range.until) continue;
    const date = query.time_increment === "1" ? row.date : "";
    const key = `${levelKey(query.level, ad)}|${date}`;
    const group = groups.get(key) ?? { fields: levelFields(query.level, ad, meta), date, rows: [] };
    group.rows.push(row);
    groups.set(key, group);
  }
  return [...groups.values()]
    .toSorted((a, b) => a.date.localeCompare(b.date))
    .map((group) => ({
      ...group.fields,
      ...insightJson(group.rows, group.date === "" ? range : { since: group.date, until: group.date }),
    }));
}

export function paged(c: Context, rows: readonly Json[], fields: readonly string[]) {
  const limit = pageLimit.parse(c.req.query("limit") ?? PAGE_LIMIT.fallback);
  const offset = decodeCursor(c.req.query("after"));
  const end = offset + limit;
  const next = new URL(c.req.url);
  next.searchParams.set("after", encodeCursor(end));
  return {
    data: rows.slice(offset, end).map((row) => pick(row, fields)),
    paging: {
      cursors: { before: encodeCursor(offset), after: encodeCursor(end) },
      ...(end < rows.length ? { next: next.toString() } : {}),
    },
  };
}

function accountOf(c: Context, data: MockDataset): string | undefined {
  const node = c.req.param("node") ?? "";
  return node === `act_${data.accounts.metaAdAccountId}` ? data.accounts.metaAdAccountId : undefined;
}

const OBJECT_MISSING_SUBCODE = 33;

function missing(c: Context, id: string) {
  const { error } = metaError(
    400,
    `Unsupported request. Object with ID '${id}' does not exist, cannot be loaded due to missing permissions, or does not support this operation`,
  );
  return c.json({ error: { ...error, error_subcode: OBJECT_MISSING_SUBCODE } }, 400);
}

type Update =
  { readonly kind: "updated"; readonly meta: Meta } | { readonly kind: "missing" } | { readonly kind: "no_budget" };

function applyUpdate(meta: Meta, id: string, change: z.infer<typeof updateBody>): Update {
  const patch = <T extends { readonly id: string; readonly status: string }>(row: T): T =>
    row.id === id
      ? {
          ...row,
          ...(change.status === undefined ? {} : { status: change.status }),
          ...(change.name === undefined ? {} : { name: change.name }),
          ...(change.daily_budget === undefined || !("dailyBudgetPaise" in row)
            ? {}
            : { dailyBudgetPaise: change.daily_budget }),
        }
      : row;
  const found = [meta.campaigns, meta.adsets, meta.ads].some((rows) => rows.some((row) => row.id === id));
  if (!found) return { kind: "missing" };
  if (change.daily_budget !== undefined && meta.ads.some((ad) => ad.id === id)) return { kind: "no_budget" };
  return {
    kind: "updated",
    meta: { ...meta, campaigns: meta.campaigns.map(patch), adsets: meta.adsets.map(patch), ads: meta.ads.map(patch) },
  };
}

export function metaRoutes(store: MockStore) {
  const app = new Hono();

  app.get("/:version/:node/:edge", (c) => {
    const data = store.state().data;
    const account = accountOf(c, data);
    if (account === undefined) return missing(c, c.req.param("node"));
    if (c.req.param("edge") === "insights") {
      const query = insightsQuery.safeParse(c.req.query());
      if (!query.success) return c.json(metaError(400, "Invalid parameter"), 400);
      const fields = splitFields(c.req.query("fields"), ["impressions", "spend"]);
      const keep = [...fields, "date_start", "date_stop"];
      return c.json(paged(c, insights(data.meta, query.data, localDay(store.now(), data.timeZone)), keep));
    }
    const rows = edgeRows(data.meta, c.req.param("edge"), account);
    if (rows === undefined)
      return c.json(metaError(400, `Tried accessing nonexisting field (${c.req.param("edge")})`), 400);
    return c.json(paged(c, rows, ["id", ...splitFields(c.req.query("fields"), [])]));
  });

  app.get("/:version/:node", (c) => {
    const data = store.state().data;
    const row = nodeJson(data.meta, c.req.param("node"), data.accounts.metaAdAccountId);
    if (row === undefined) return missing(c, c.req.param("node"));
    return c.json(pick(row, ["id", ...splitFields(c.req.query("fields"), [])]));
  });

  app.post("/:version/:node", async (c) => {
    const id = c.req.param("node");
    const body = updateBody.safeParse(await readParams(c));
    if (!body.success) return c.json(metaError(400, "Invalid parameter"), 400);
    const next = applyUpdate(store.state().data.meta, id, body.data);
    if (next.kind === "missing") return missing(c, id);
    if (next.kind === "no_budget") return c.json(metaError(400, "Invalid parameter (daily_budget)"), 400);
    store.update((state) => ({ ...state, data: { ...state.data, meta: next.meta } }));
    store.record({ method: "POST", path: c.req.path, body: body.data });
    return c.json({ success: true });
  });

  app.post("/:version/:node/customaudiences", async (c) => {
    const data = store.state().data;
    if (accountOf(c, data) === undefined) return missing(c, c.req.param("node"));
    const body = audienceBody.safeParse(await readParams(c));
    if (!body.success) return c.json(metaError(400, "Invalid parameter"), 400);
    const audience = {
      id: store.nextId(),
      name: body.data.name,
      description: body.data.description,
      subtype: body.data.subtype,
      approximateCount: 0,
    };
    store.update((state) => ({
      ...state,
      data: {
        ...state.data,
        meta: { ...state.data.meta, customAudiences: [...state.data.meta.customAudiences, audience] },
      },
    }));
    store.record({ method: "POST", path: c.req.path, body: body.data });
    return c.json({ id: audience.id });
  });

  app.post("/:version/:node/users", async (c) => {
    const id = c.req.param("node");
    if (!store.state().data.meta.customAudiences.some((audience) => audience.id === id)) return missing(c, id);
    const body = usersBody.safeParse(await readParams(c));
    if (!body.success) return c.json(metaError(400, "Invalid parameter (payload)"), 400);
    const entries = body.data.payload.data.map((entry) => (Array.isArray(entry) ? entry : [entry]));
    const invalid = entries.filter((entry) => !entry.every((value) => /^[a-f0-9]{64}$/.test(value))).length;
    store.update((state) => ({
      ...state,
      data: {
        ...state.data,
        meta: {
          ...state.data.meta,
          customAudiences: state.data.meta.customAudiences.map((audience) =>
            audience.id === id
              ? { ...audience, approximateCount: audience.approximateCount + entries.length - invalid }
              : audience,
          ),
        },
      },
    }));
    store.record({
      method: "POST",
      path: c.req.path,
      body: { schema: body.data.payload.schema, count: entries.length },
    });
    return c.json({
      audience_id: id,
      session_id: store.nextId(),
      num_received: entries.length,
      num_invalid_entries: invalid,
      invalid_entry_samples: {},
    });
  });

  return app;
}

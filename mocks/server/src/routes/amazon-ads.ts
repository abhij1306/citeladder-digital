import { gzipSync } from "node:zlib";
import { Hono, type Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { z } from "zod";
import { emptyAmazonAds, REPORT_TYPES, type AmazonAdsData } from "../amazon-ads-data.ts";
import { decodeCursor, encodeCursor, type Platform } from "../platform.ts";
import type { MockStore } from "../store.ts";

export const AMAZON_ADS_PREFIX = "/amazon-ads";
const TOKEN_PATH = `${AMAZON_ADS_PREFIX}/auth/o2/token`;
const DOWNLOAD_PATH = `${AMAZON_ADS_PREFIX}/reports-download/`;
const PAGE = 100;

export const amazonAdsPlatform: Platform = {
  prefix: AMAZON_ADS_PREFIX,
  authorized: (c) =>
    c.req.path === TOKEN_PATH ||
    c.req.path.startsWith(DOWNLOAD_PATH) ||
    (/^Bearer Atza\|\S+$/.test(c.req.header("authorization") ?? "") &&
      (c.req.header("amazon-advertising-api-clientid") ?? "") !== ""),
  error: (status, message) => ({ code: String(status), details: message }),
};

function fail(c: Context, status: ContentfulStatusCode, message: string) {
  return c.json(amazonAdsPlatform.error(status, message), status);
}

function data(store: MockStore): AmazonAdsData {
  return store.state().data.amazonAds ?? emptyAmazonAds();
}

function save(store: MockStore, change: (ads: AmazonAdsData) => AmazonAdsData) {
  store.update((state) => ({ ...state, data: { ...state.data, amazonAds: change(data(store)) } }));
}

function scoped(c: Context, store: MockStore): boolean {
  return c.req.header("amazon-advertising-api-scope") === data(store).profileId;
}

const listBody = z.object({
  campaignIdFilter: z.object({ include: z.array(z.string()) }).optional(),
  stateFilter: z.object({ include: z.array(z.string()) }).optional(),
  maxResults: z.number().int().positive().optional(),
  nextToken: z.string().optional(),
});

function rupees(paise: number): number {
  return paise / 100;
}

function paise(rupeeAmount: number): number {
  return Math.round(rupeeAmount * 100);
}

async function body(c: Context): Promise<unknown> {
  return c.req.json<unknown>().catch(() => null);
}

function listed<T extends { readonly campaignId: string; readonly state: string }>(
  rows: readonly T[],
  filter: z.infer<typeof listBody>,
) {
  const matching = rows.filter(
    (row) =>
      (filter.campaignIdFilter?.include.includes(row.campaignId) ?? true) &&
      (filter.stateFilter?.include.includes(row.state) ?? true),
  );
  const offset = decodeCursor(filter.nextToken);
  const end = offset + Math.min(filter.maxResults ?? PAGE, PAGE);
  return { rows: matching.slice(offset, end), nextToken: end < matching.length ? encodeCursor(end) : undefined };
}

type ListSpec<T> = {
  readonly path: string;
  readonly key: string;
  readonly rows: (ads: AmazonAdsData) => readonly T[];
  readonly render: (row: T) => unknown;
};

function listRoute<T extends { readonly campaignId: string; readonly state: string }>(
  app: Hono,
  store: MockStore,
  spec: ListSpec<T>,
) {
  app.post(spec.path, async (c) => {
    if (!scoped(c, store)) return fail(c, 403, "Amazon-Advertising-API-Scope is not a profile of this login");
    const filter = listBody.safeParse(await body(c));
    if (!filter.success) return fail(c, 400, "Invalid list request");
    const page = listed(spec.rows(data(store)), filter.data);
    return c.json({ [spec.key]: page.rows.map(spec.render), nextToken: page.nextToken });
  });
}

function campaignJson(row: AmazonAdsData["campaigns"][number]) {
  return {
    campaignId: row.campaignId,
    name: row.name,
    state: row.state,
    targetingType: "MANUAL",
    budget: { budget: rupees(row.dailyBudgetPaise), budgetType: "DAILY" },
  };
}

function listRoutes(app: Hono, store: MockStore) {
  listRoute(app, store, {
    path: "/sp/campaigns/list",
    key: "campaigns",
    rows: (ads) => ads.campaigns,
    render: campaignJson,
  });
  listRoute(app, store, {
    path: "/sp/keywords/list",
    key: "keywords",
    rows: (ads) => ads.keywords,
    render: (row) => ({
      keywordId: row.keywordId,
      campaignId: row.campaignId,
      adGroupId: row.adGroupId,
      keywordText: row.keywordText,
      matchType: row.matchType,
      state: row.state,
      bid: rupees(row.bidPaise),
    }),
  });
  listRoute(app, store, {
    path: "/sp/targets/list",
    key: "targetingClauses",
    rows: (ads) => ads.targets,
    render: (row) => ({
      targetId: row.targetId,
      campaignId: row.campaignId,
      adGroupId: row.adGroupId,
      state: row.state,
      expression: [{ type: "QUERY_HIGH_REL_MATCHES" }],
      bid: rupees(row.bidPaise),
    }),
  });
  listRoute(app, store, {
    path: "/sp/campaignNegativeKeywords/list",
    key: "campaignNegativeKeywords",
    rows: (ads) => ads.negatives,
    render: (row) => row,
  });
}

const campaignUpdates = z.object({
  campaigns: z.array(
    z.object({
      campaignId: z.string(),
      state: z.enum(["ENABLED", "PAUSED"]).optional(),
      budget: z.object({ budget: z.number().positive(), budgetType: z.literal("DAILY") }).optional(),
    }),
  ),
});
const bidUpdates = z.object({
  keywords: z.array(z.object({ keywordId: z.string(), bid: z.number().min(1) })).optional(),
  targetingClauses: z.array(z.object({ targetId: z.string(), bid: z.number().min(1) })).optional(),
});
const negativeCreates = z.object({
  campaignNegativeKeywords: z.array(
    z.object({
      campaignId: z.string(),
      keywordText: z.string().min(1),
      matchType: z.enum(["NEGATIVE_EXACT", "NEGATIVE_PHRASE"]),
      state: z.literal("ENABLED"),
    }),
  ),
});

function multiStatus(key: string, results: readonly (string | null)[]) {
  return {
    [key]: {
      success: results.flatMap((error, index) => (error === null ? [{ index }] : [])),
      error: results.flatMap((error, index) =>
        error === null ? [] : [{ index, errors: [{ errorType: "entityNotFoundError", errorValue: error }] }],
      ),
    },
  };
}

function writeRoutes(app: Hono, store: MockStore) {
  app.put("/sp/campaigns", async (c) => {
    const parsed = campaignUpdates.safeParse(await body(c));
    if (!scoped(c, store) || !parsed.success) return fail(c, 400, "Invalid campaign update");
    const ads = data(store);
    const results = parsed.data.campaigns.map((update) =>
      ads.campaigns.some((row) => row.campaignId === update.campaignId) ? null : update.campaignId,
    );
    save(store, (current) => ({
      ...current,
      campaigns: current.campaigns.map((row) => {
        const update = parsed.data.campaigns.find((entry) => entry.campaignId === row.campaignId);
        if (update === undefined) return row;
        return {
          ...row,
          state: update.state ?? row.state,
          dailyBudgetPaise: update.budget === undefined ? row.dailyBudgetPaise : paise(update.budget.budget),
        };
      }),
    }));
    store.record({ method: "PUT", path: c.req.path, body: parsed.data });
    return c.json(multiStatus("campaigns", results), 207);
  });

  app.put("/sp/keywords", async (c) => bids(c, store, "keywords"));
  app.put("/sp/targets", async (c) => bids(c, store, "targetingClauses"));

  app.post("/sp/campaignNegativeKeywords", async (c) => {
    const parsed = negativeCreates.safeParse(await body(c));
    if (!scoped(c, store) || !parsed.success) return fail(c, 400, "Invalid negative keyword create");
    const ads = data(store);
    const results = parsed.data.campaignNegativeKeywords.map((row) =>
      ads.campaigns.some((campaign) => campaign.campaignId === row.campaignId) ? null : row.campaignId,
    );
    const created = parsed.data.campaignNegativeKeywords
      .filter((_, index) => results[index] === null)
      .map((row) => ({ ...row, campaignNegativeKeywordId: store.nextId() }));
    save(store, (current) => ({ ...current, negatives: [...current.negatives, ...created] }));
    store.record({ method: "POST", path: c.req.path, body: parsed.data });
    return c.json(multiStatus("campaignNegativeKeywords", results), 207);
  });
}

async function bids(c: Context, store: MockStore, key: "keywords" | "targetingClauses") {
  const parsed = bidUpdates.safeParse(await body(c));
  if (!scoped(c, store) || !parsed.success) return fail(c, 400, "Invalid bid update");
  const changes = new Map(
    key === "keywords"
      ? (parsed.data.keywords ?? []).map((row) => [row.keywordId, paise(row.bid)] as const)
      : (parsed.data.targetingClauses ?? []).map((row) => [row.targetId, paise(row.bid)] as const),
  );
  const ads = data(store);
  const known = new Set(
    key === "keywords" ? ads.keywords.map((row) => row.keywordId) : ads.targets.map((row) => row.targetId),
  );
  const results = [...changes.keys()].map((entry) => (known.has(entry) ? null : entry));
  save(store, (current) => ({
    ...current,
    keywords: current.keywords.map((row) => ({
      ...row,
      bidPaise: (key === "keywords" ? changes.get(row.keywordId) : undefined) ?? row.bidPaise,
    })),
    targets: current.targets.map((row) => ({
      ...row,
      bidPaise: (key === "targetingClauses" ? changes.get(row.targetId) : undefined) ?? row.bidPaise,
    })),
  }));
  store.record({ method: "PUT", path: c.req.path, body: parsed.data });
  return c.json(multiStatus(key, results), 207);
}

const reportRequest = z.object({
  startDate: z.iso.date(),
  endDate: z.iso.date(),
  configuration: z.object({
    adProduct: z.literal("SPONSORED_PRODUCTS"),
    reportTypeId: z.enum(REPORT_TYPES),
    columns: z.array(z.string()).min(1),
    timeUnit: z.literal("DAILY"),
    format: z.literal("GZIP_JSON"),
    filters: z.array(z.object({ field: z.literal("keywordType"), values: z.array(z.string()) })).optional(),
  }),
});
type ReportRequest = z.infer<typeof reportRequest>;

function reportRows(ads: AmazonAdsData, request: ReportRequest): readonly Record<string, unknown>[] {
  const targeting = request.configuration.filters?.[0]?.values.some((value) => value.startsWith("TARGETING")) ?? false;
  const kind = {
    spCampaigns: "campaign",
    spTargeting: targeting ? "target" : "keyword",
    spSearchTerm: "searchTerm",
    spAdvertisedProduct: "product",
  } as const;
  return ads.reports[kind[request.configuration.reportTypeId]].filter(
    (row) => row.date >= request.startDate && row.date <= request.endDate,
  );
}

function decodeReport(reportId: string): unknown {
  try {
    return JSON.parse(Buffer.from(reportId, "base64url").toString("utf8"));
  } catch {
    return null;
  }
}

function reportRoutes(app: Hono, store: MockStore) {
  app.post("/reporting/reports", async (c) => {
    const parsed = reportRequest.safeParse(await body(c));
    if (!scoped(c, store) || !parsed.success) return fail(c, 400, "Invalid report request");
    const reportId = Buffer.from(JSON.stringify(parsed.data)).toString("base64url");
    store.record({ method: "POST", path: c.req.path, body: parsed.data });
    return c.json({ reportId, status: "PENDING" });
  });

  app.get("/reporting/reports/:reportId", (c) => {
    const reportId = c.req.param("reportId");
    const origin = new URL(c.req.url).origin;
    return c.json({
      reportId,
      status: "COMPLETED",
      url: `${origin}${DOWNLOAD_PATH}${reportId}`,
      failureReason: null,
    });
  });

  app.get("/reports-download/:reportId", (c) => {
    const decoded = reportRequest.safeParse(decodeReport(c.req.param("reportId")));
    if (!decoded.success) return fail(c, 404, "Report not found");
    const columns = decoded.data.configuration.columns;
    const rows = reportRows(data(store), decoded.data).map((row) =>
      Object.fromEntries(columns.map((column) => [column, row[column] ?? null])),
    );
    return c.body(gzipSync(JSON.stringify(rows)), 200, { "content-type": "application/octet-stream" });
  });
}

export function amazonAdsRoutes(store: MockStore) {
  const app = new Hono();
  app.post("/auth/o2/token", async (c) => {
    const form = await c.req.parseBody();
    if (
      form["grant_type"] !== "refresh_token" ||
      !form["refresh_token"] ||
      !form["client_id"] ||
      !form["client_secret"]
    ) {
      return c.json({ error: "invalid_request", error_description: "refresh_token grant needs its fields" }, 400);
    }
    return c.json({ access_token: `Atza|ads-${store.nextId()}`, token_type: "bearer", expires_in: 3600 });
  });
  app.get("/v2/profiles", (c) =>
    c.json([
      { profileId: Number(data(store).profileId), countryCode: "IN", currencyCode: "INR", timezone: "Asia/Kolkata" },
    ]),
  );
  listRoutes(app, store);
  writeRoutes(app, store);
  reportRoutes(app, store);
  return app;
}

import { gunzipSync } from "node:zlib";
import { LIMITS, clientEnvName } from "@citeladder/core";
import { z } from "zod";
import { AMAZON_LWA_TOKEN_URL, lwaAccessToken, secureUrl } from "../amazon-sp/lwa.ts";
import {
  blankToNull,
  engineHttp,
  health,
  requestJson,
  type EngineHttp,
  type Fetch,
  type HealthResult,
  type HttpSettings,
  type WriteResult,
  parseSetting,
} from "../kit/index.ts";
import {
  campaignsPageSchema,
  keywordsPageSchema,
  multiStatusSchema,
  negativesPageSchema,
  profilesSchema,
  REPORT_ROWS,
  reportCreatedSchema,
  reportStatusSchema,
  targetsPageSchema,
  type BidPlan,
  type BidStep,
  type ReportKind,
} from "./schemas.ts";

export const AMAZON_ADS_EU_BASE = "https://advertising-api-eu.amazon.com";

export type AmazonAdsConfig = {
  readonly http: EngineHttp;
  readonly download: Fetch;
  readonly profileId: string;
};

export type AdsCampaign = z.infer<typeof campaignsPageSchema>["campaigns"][number];

const MEDIA = {
  campaign: "application/vnd.spCampaign.v3+json",
  keyword: "application/vnd.spKeyword.v3+json",
  target: "application/vnd.spTargetingClause.v3+json",
  negative: "application/vnd.spCampaignNegativeKeyword.v3+json",
  report: "application/vnd.createasyncreportrequest.v3+json",
} as const;

const REPORT_SPECS: Readonly<
  Record<ReportKind, { readonly type: string; readonly groupBy: string; readonly keywordTypes?: readonly string[] }>
> = {
  campaign: { type: "spCampaigns", groupBy: "campaign" },
  keyword: { type: "spTargeting", groupBy: "targeting", keywordTypes: ["BROAD", "PHRASE", "EXACT"] },
  target: {
    type: "spTargeting",
    groupBy: "targeting",
    keywordTypes: ["TARGETING_EXPRESSION", "TARGETING_EXPRESSION_PREDEFINED"],
  },
  searchTerm: { type: "spSearchTerm", groupBy: "searchTerm" },
  product: { type: "spAdvertisedProduct", groupBy: "advertiser" },
};

const adsIdText = z.string().regex(/^\d{1,30}$/);

export function amazonAdsFromEnv(
  env: NodeJS.ProcessEnv,
  input: { readonly clientSlug: string; readonly settings: HttpSettings },
): AmazonAdsConfig | null {
  const profileVariable = clientEnvName({ prefix: "AMAZON_ADS_PROFILE_ID", clientSlug: input.clientSlug });
  const apiBase = blankToNull(env["AMAZON_ADS_API_BASE"]);
  const clientId = blankToNull(env["AMAZON_ADS_CLIENT_ID"]);
  const clientSecret = blankToNull(env["AMAZON_ADS_CLIENT_SECRET"]);
  const refreshToken = blankToNull(
    env[clientEnvName({ prefix: "AMAZON_ADS_REFRESH_TOKEN", clientSlug: input.clientSlug })],
  );
  const profileId = blankToNull(env[profileVariable]);
  if (apiBase === null || clientId === null || clientSecret === null || refreshToken === null || profileId === null) {
    return null;
  }
  const { settings } = input;
  const tokenUrl = secureUrl("AMAZON_ADS_LWA_URL", blankToNull(env["AMAZON_ADS_LWA_URL"]) ?? AMAZON_LWA_TOKEN_URL);
  const token = lwaAccessToken({ tokenUrl, clientId, clientSecret, refreshToken }, { engine: "amazon_ads", settings });
  const withToken: Fetch = async (url, init) => {
    const headers = new Headers(init?.headers);
    headers.set("authorization", `Bearer ${await token()}`);
    return settings.fetch(url, { ...init, headers });
  };
  const scope = parseSetting(profileVariable, { schema: adsIdText, value: profileId });
  return {
    http: engineHttp(
      {
        engine: "amazon_ads",
        baseUrl: secureUrl("AMAZON_ADS_API_BASE", apiBase),
        headers: { "amazon-advertising-api-clientid": clientId, "amazon-advertising-api-scope": scope },
      },
      { ...settings, fetch: withToken },
    ),
    download: settings.fetch,
    profileId: scope,
  };
}

export function amazonAdsHealth(cfg: AmazonAdsConfig): Promise<HealthResult> {
  return health(cfg.http, async () => {
    const profiles = await requestJson(cfg.http, { method: "GET", path: "/v2/profiles", schema: profilesSchema });
    const profile = profiles.find((row) => row.profileId === cfg.profileId);
    if (profile === undefined) throw new Error(`profile ${cfg.profileId} is not visible to this login`);
    return `advertising profile ${profile.profileId} (${profile.countryCode}, ${profile.currencyCode}) answers`;
  });
}

type Page<T> = { readonly rows: readonly T[]; readonly next: string | null };

async function allPages<T>(fetchPage: (token: string | null) => Promise<Page<T>>): Promise<T[]> {
  const rows: T[] = [];
  const step = async (token: string | null, count: number): Promise<T[]> => {
    const page = await fetchPage(token);
    rows.push(...page.rows);
    if (page.next === null) return rows;
    if (count >= LIMITS.engineListPages) throw new Error(`Amazon Ads returned more than ${count} pages`);
    return step(page.next, count + 1);
  };
  return step(null, 1);
}

type ListCall<T, R> = {
  readonly path: string;
  readonly mediaType: string;
  readonly filter: Readonly<Record<string, unknown>>;
  readonly schema: z.ZodType<T>;
  readonly rows: (page: T) => readonly R[];
};

const nextTokenSchema = z.object({ nextToken: z.string().nullish() });

function list<T, R>(cfg: AmazonAdsConfig, call: ListCall<T, R>) {
  return allPages<R>(async (token) => {
    const page = await requestJson(cfg.http, {
      method: "POST",
      path: call.path,
      mediaType: call.mediaType,
      body: { ...call.filter, maxResults: LIMITS.amazonAdsPageSize, ...(token === null ? {} : { nextToken: token }) },
      schema: call.schema,
    });
    const next = nextTokenSchema.parse(page).nextToken ?? null;
    return { rows: call.rows(page), next };
  });
}

const enabledOrPaused = { stateFilter: { include: ["ENABLED", "PAUSED"] } };

export function listCampaigns(cfg: AmazonAdsConfig, campaignIds: readonly string[]) {
  return list(cfg, {
    path: "/sp/campaigns/list",
    mediaType: MEDIA.campaign,
    filter: { campaignIdFilter: { include: campaignIds } },
    schema: campaignsPageSchema,
    rows: (page) => page.campaigns,
  });
}

export function listKeywords(cfg: AmazonAdsConfig, campaignId: string) {
  return list(cfg, {
    path: "/sp/keywords/list",
    mediaType: MEDIA.keyword,
    filter: { campaignIdFilter: { include: [campaignId] }, ...enabledOrPaused },
    schema: keywordsPageSchema,
    rows: (page) => page.keywords,
  });
}

export function listTargets(cfg: AmazonAdsConfig, campaignId: string) {
  return list(cfg, {
    path: "/sp/targets/list",
    mediaType: MEDIA.target,
    filter: { campaignIdFilter: { include: [campaignId] }, ...enabledOrPaused },
    schema: targetsPageSchema,
    rows: (page) => page.targetingClauses,
  });
}

export function listNegativeKeywords(cfg: AmazonAdsConfig, campaignId: string) {
  return list(cfg, {
    path: "/sp/campaignNegativeKeywords/list",
    mediaType: MEDIA.negative,
    filter: { campaignIdFilter: { include: [campaignId] }, stateFilter: { include: ["ENABLED"] } },
    schema: negativesPageSchema,
    rows: (page) => page.campaignNegativeKeywords,
  });
}

export type ReportWindow = { readonly from: string; readonly to: string };

async function reportUrl(cfg: AmazonAdsConfig, reportId: string, polls: number): Promise<string> {
  const status = await requestJson(cfg.http, {
    method: "GET",
    path: `/reporting/reports/${encodeURIComponent(reportId)}`,
    mediaType: MEDIA.report,
    schema: reportStatusSchema,
  });
  if (status.status === "COMPLETED") {
    if (typeof status.url === "string") return status.url;
    throw new Error(`report ${reportId} completed without a download URL`);
  }
  if (status.status === "FAILED") throw new Error(`report ${reportId} failed: ${status.failureReason ?? "no reason"}`);
  if (polls >= LIMITS.amazonAdsReportPolls) throw new Error(`report ${reportId} was not ready after ${polls} polls`);
  await cfg.http.retry.sleep(LIMITS.amazonAdsReportPollMs);
  return reportUrl(cfg, reportId, polls + 1);
}

async function downloadRows(cfg: AmazonAdsConfig, url: string): Promise<unknown> {
  const response = await cfg.download(url, { method: "GET", signal: AbortSignal.timeout(cfg.http.timeoutMs) });
  if (!response.ok) throw new Error(`report download answered ${response.status}`);
  const declared = Number(response.headers.get("content-length") ?? 0);
  if (declared > LIMITS.amazonAdsReportBytes) {
    await response.body?.cancel();
    throw new Error("report download is larger than allowed");
  }
  const packed = Buffer.from(await response.arrayBuffer());
  if (packed.byteLength > LIMITS.amazonAdsReportBytes) throw new Error("report download is larger than allowed");
  return JSON.parse(gunzipSync(packed, { maxOutputLength: LIMITS.amazonAdsReportBytes }).toString("utf8"));
}

async function report<S extends z.ZodObject>(
  cfg: AmazonAdsConfig,
  input: { readonly kind: ReportKind; readonly window: ReportWindow; readonly schema: S },
): Promise<z.infer<S>[]> {
  const { window, schema } = input;
  const spec = REPORT_SPECS[input.kind];
  const columns = Object.keys(schema.shape);
  const created = await requestJson(cfg.http, {
    method: "POST",
    path: "/reporting/reports",
    mediaType: MEDIA.report,
    body: {
      name: `citeladder ${input.kind} ${window.from} ${window.to}`,
      startDate: window.from,
      endDate: window.to,
      configuration: {
        adProduct: "SPONSORED_PRODUCTS",
        groupBy: [spec.groupBy],
        columns,
        reportTypeId: spec.type,
        timeUnit: "DAILY",
        format: "GZIP_JSON",
        ...(spec.keywordTypes === undefined ? {} : { filters: [{ field: "keywordType", values: spec.keywordTypes }] }),
      },
    },
    schema: reportCreatedSchema,
  });
  const url = await reportUrl(cfg, created.reportId, 1);
  const rows = z.array(z.unknown()).parse(await downloadRows(cfg, url));
  return rows.map((row) => schema.parse(row));
}

export const campaignReport = (cfg: AmazonAdsConfig, window: ReportWindow) =>
  report(cfg, { kind: "campaign", window, schema: REPORT_ROWS.campaign });
export const keywordReport = (cfg: AmazonAdsConfig, window: ReportWindow) =>
  report(cfg, { kind: "keyword", window, schema: REPORT_ROWS.keyword });
export const targetReport = (cfg: AmazonAdsConfig, window: ReportWindow) =>
  report(cfg, { kind: "target", window, schema: REPORT_ROWS.target });
export const searchTermReport = (cfg: AmazonAdsConfig, window: ReportWindow) =>
  report(cfg, { kind: "searchTerm", window, schema: REPORT_ROWS.searchTerm });
export const productReport = (cfg: AmazonAdsConfig, window: ReportWindow) =>
  report(cfg, { kind: "product", window, schema: REPORT_ROWS.product });

type MultiWrite = {
  readonly method: "POST" | "PUT";
  readonly path: string;
  readonly mediaType: string;
  readonly key: string;
  readonly items: readonly Readonly<Record<string, unknown>>[];
  readonly idempotencyKey: string;
};

async function multiWrite(cfg: AmazonAdsConfig, write: MultiWrite): Promise<string | null> {
  const response = await requestJson(cfg.http, {
    method: write.method,
    path: write.path,
    mediaType: write.mediaType,
    body: { [write.key]: write.items },
    idempotencyKey: write.idempotencyKey,
    schema: multiStatusSchema,
  });
  const result = response[write.key];
  if (result === undefined) return `Amazon Ads did not report the ${write.key} write`;
  const failed = result.error.flatMap((entry) => entry.errors.map((error) => error.errorType));
  if (failed.length > 0)
    return `Amazon Ads refused ${result.error.length} of ${write.items.length}: ${failed.join(", ")}`;
  return result.success.length === write.items.length
    ? null
    : `Amazon Ads confirmed ${result.success.length} of ${write.items.length}`;
}

function paiseOf(rupees: number): number {
  return Math.round(rupees * 100);
}

async function campaignOf(cfg: AmazonAdsConfig, campaignId: string): Promise<AdsCampaign | null> {
  const [campaign] = await listCampaigns(cfg, [campaignId]);
  return campaign ?? null;
}

function writeOutcome(refusal: string | null, ref: string): WriteResult {
  return refusal === null ? { kind: "applied", ref } : { kind: "refused", note: refusal };
}

export type SetCampaignBudget = {
  readonly campaignId: string;
  readonly dailyBudgetPaise: number;
  readonly expectedPaise: number;
  readonly idempotencyKey: string;
};

export async function setCampaignBudget(cfg: AmazonAdsConfig, input: SetCampaignBudget): Promise<WriteResult> {
  if (!Number.isSafeInteger(input.dailyBudgetPaise) || input.dailyBudgetPaise < LIMITS.amazonAdsMinBudgetPaise) {
    return { kind: "refused", note: "the daily budget must be at least ₹1 in whole paise" };
  }
  const campaign = await campaignOf(cfg, input.campaignId);
  if (campaign === null)
    return { kind: "drifted", note: `campaign ${input.campaignId} no longer exists in Amazon Ads` };
  if (campaign.budget.budgetType !== "DAILY") {
    return { kind: "refused", note: `campaign ${campaign.campaignId} has a ${campaign.budget.budgetType} budget` };
  }
  const current = paiseOf(campaign.budget.budget);
  if (current === input.dailyBudgetPaise) return { kind: "unchanged", ref: campaign.campaignId };
  if (current !== input.expectedPaise) {
    return {
      kind: "drifted",
      note: `campaign ${campaign.campaignId} daily budget is ${current} paise, expected ${input.expectedPaise}`,
    };
  }
  const refusal = await multiWrite(cfg, {
    method: "PUT",
    path: "/sp/campaigns",
    mediaType: MEDIA.campaign,
    key: "campaigns",
    items: [{ campaignId: campaign.campaignId, budget: { budget: input.dailyBudgetPaise / 100, budgetType: "DAILY" } }],
    idempotencyKey: input.idempotencyKey,
  });
  return writeOutcome(refusal, campaign.campaignId);
}

export type PauseCampaign = { readonly campaignId: string; readonly idempotencyKey: string };

export async function pauseCampaign(cfg: AmazonAdsConfig, input: PauseCampaign): Promise<WriteResult> {
  const campaign = await campaignOf(cfg, input.campaignId);
  if (campaign === null)
    return { kind: "drifted", note: `campaign ${input.campaignId} no longer exists in Amazon Ads` };
  if (campaign.state === "PAUSED") return { kind: "unchanged", ref: campaign.campaignId };
  if (campaign.state !== "ENABLED") {
    return { kind: "drifted", note: `campaign ${campaign.campaignId} is ${campaign.state}, expected ENABLED` };
  }
  const refusal = await multiWrite(cfg, {
    method: "PUT",
    path: "/sp/campaigns",
    mediaType: MEDIA.campaign,
    key: "campaigns",
    items: [{ campaignId: campaign.campaignId, state: "PAUSED" }],
    idempotencyKey: input.idempotencyKey,
  });
  return writeOutcome(refusal, campaign.campaignId);
}

export type AddNegativeKeywords = {
  readonly campaignId: string;
  readonly terms: readonly string[];
  readonly idempotencyKey: string;
};

function normalTerm(term: string): string {
  return term.trim().toLowerCase().replaceAll(/\s+/g, " ");
}

export async function addNegativeKeywords(cfg: AmazonAdsConfig, input: AddNegativeKeywords): Promise<WriteResult> {
  const terms = [...new Set(input.terms.map(normalTerm).filter((term) => term !== ""))];
  if (terms.length === 0 || terms.length > LIMITS.amazonAdsWriteBatch) {
    return { kind: "refused", note: `between 1 and ${LIMITS.amazonAdsWriteBatch} negative terms are needed` };
  }
  const campaign = await campaignOf(cfg, input.campaignId);
  if (campaign === null)
    return { kind: "drifted", note: `campaign ${input.campaignId} no longer exists in Amazon Ads` };
  if (campaign.state === "ARCHIVED") return { kind: "drifted", note: `campaign ${campaign.campaignId} is archived` };
  const existing = await listNegativeKeywords(cfg, campaign.campaignId);
  const held = new Set(
    existing.filter((row) => row.matchType === "NEGATIVE_EXACT").map((row) => normalTerm(row.keywordText)),
  );
  const missing = terms.filter((term) => !held.has(term));
  if (missing.length === 0) return { kind: "unchanged", ref: campaign.campaignId };
  const refusal = await multiWrite(cfg, {
    method: "POST",
    path: "/sp/campaignNegativeKeywords",
    mediaType: MEDIA.negative,
    key: "campaignNegativeKeywords",
    items: missing.map((keywordText) => ({
      campaignId: campaign.campaignId,
      keywordText,
      matchType: "NEGATIVE_EXACT",
      state: "ENABLED",
    })),
    idempotencyKey: input.idempotencyKey,
  });
  return writeOutcome(refusal, campaign.campaignId);
}

function changedPaise({ bidPaise, changePct }: { readonly bidPaise: number; readonly changePct: number }): number {
  return Math.max(LIMITS.amazonAdsMinBidPaise, Math.round((bidPaise * (100 + changePct)) / 100));
}

type LiveBid = { readonly id: string; readonly paise: number };

async function enabledBids(cfg: AmazonAdsConfig, campaignId: string) {
  const [keywords, targets] = await Promise.all([listKeywords(cfg, campaignId), listTargets(cfg, campaignId)]);
  return {
    keywords: keywords.flatMap((row): LiveBid[] =>
      row.state === "ENABLED" && row.bid !== undefined ? [{ id: row.keywordId, paise: paiseOf(row.bid) }] : [],
    ),
    targets: targets.flatMap((row): LiveBid[] =>
      row.state === "ENABLED" && row.bid !== undefined ? [{ id: row.targetId, paise: paiseOf(row.bid) }] : [],
    ),
  };
}

async function notEnabled(cfg: AmazonAdsConfig, campaignId: string): Promise<string | null> {
  const campaign = await campaignOf(cfg, campaignId);
  if (campaign === null) return `campaign ${campaignId} no longer exists in Amazon Ads`;
  return campaign.state === "ENABLED" ? null : `campaign ${campaignId} is ${campaign.state}, expected ENABLED`;
}

export type BidPlanning =
  { readonly kind: "planned"; readonly plan: BidPlan } | Extract<WriteResult, { kind: "drifted" | "refused" }>;

export async function planBids(
  cfg: AmazonAdsConfig,
  input: { readonly campaignId: string; readonly changePct: number },
): Promise<BidPlanning> {
  const { campaignId, changePct } = input;
  const drift = await notEnabled(cfg, campaignId);
  if (drift !== null) return { kind: "drifted", note: drift };
  const live = await enabledBids(cfg, campaignId);
  if (live.keywords.length + live.targets.length === 0) {
    return { kind: "refused", note: `campaign ${campaignId} has no enabled keyword or target with its own bid` };
  }
  if (live.keywords.length > LIMITS.amazonAdsWriteBatch || live.targets.length > LIMITS.amazonAdsWriteBatch) {
    return { kind: "refused", note: `campaign ${campaignId} has more bids than one approved change covers` };
  }
  const step = (bid: LiveBid): BidStep => ({
    id: bid.id,
    from_paise: bid.paise,
    to_paise: changedPaise({ bidPaise: bid.paise, changePct }),
  });
  return {
    kind: "planned",
    plan: { campaign_id: campaignId, keywords: live.keywords.map(step), targets: live.targets.map(step) },
  };
}

type PendingBids =
  { readonly kind: "pending"; readonly steps: readonly BidStep[] } | { readonly kind: "moved"; readonly note: string };

function pendingBids(what: string, steps: readonly BidStep[], live: readonly LiveBid[]): PendingBids {
  const current = new Map(live.map((bid) => [bid.id, bid.paise]));
  const moved = steps.find((step) => {
    const paise = current.get(step.id);
    return paise !== step.from_paise && paise !== step.to_paise;
  });
  if (moved !== undefined) {
    const paise = current.get(moved.id);
    const found = paise === undefined ? "no longer has an enabled bid" : `bid is ${paise} paise`;
    return {
      kind: "moved",
      note: `${what} ${moved.id} ${found}, expected ${moved.from_paise} or ${moved.to_paise} paise`,
    };
  }
  return { kind: "pending", steps: steps.filter((step) => current.get(step.id) !== step.to_paise) };
}

export type ApplyBids = { readonly plan: BidPlan; readonly idempotencyKey: string };

export async function applyBids(cfg: AmazonAdsConfig, input: ApplyBids): Promise<WriteResult> {
  const { plan } = input;
  const drift = await notEnabled(cfg, plan.campaign_id);
  if (drift !== null) return { kind: "drifted", note: drift };
  const live = await enabledBids(cfg, plan.campaign_id);
  const keywords = pendingBids("keyword", plan.keywords, live.keywords);
  const targets = pendingBids("target", plan.targets, live.targets);
  if (keywords.kind === "moved") return { kind: "drifted", note: keywords.note };
  if (targets.kind === "moved") return { kind: "drifted", note: targets.note };
  const writes: MultiWrite[] = [
    {
      method: "PUT",
      path: "/sp/keywords",
      mediaType: MEDIA.keyword,
      key: "keywords",
      items: keywords.steps.map((step) => ({ keywordId: step.id, bid: step.to_paise / 100 })),
      idempotencyKey: `${input.idempotencyKey}:keywords`,
    },
    {
      method: "PUT",
      path: "/sp/targets",
      mediaType: MEDIA.target,
      key: "targetingClauses",
      items: targets.steps.map((step) => ({ targetId: step.id, bid: step.to_paise / 100 })),
      idempotencyKey: `${input.idempotencyKey}:targets`,
    },
  ];
  const needed = writes.filter((write) => write.items.length > 0);
  if (needed.length === 0) return { kind: "unchanged", ref: plan.campaign_id };
  const refusal = await needed.reduce<Promise<string | null>>(
    async (previous, write) => (await previous) ?? (await multiWrite(cfg, write)),
    Promise.resolve(null),
  );
  return writeOutcome(refusal, plan.campaign_id);
}

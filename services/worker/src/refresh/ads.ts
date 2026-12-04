import type { AdPlatform } from "@citeladder/core";
import { z } from "zod";
import { eachRawBatch, type RawRead, type RawRow, type RawStreamName } from "@citeladder/ingest";
import type { RefreshScope } from "./shopify.ts";
import { excludedSet, isBoundedId, isoDay, lastByKey, providerId, rupeesToPaise } from "./values.ts";

const META = "facebook_marketing";
const GOOGLE = "google_ads";
export const AD_DAY_STREAMS: Readonly<Record<AdPlatform, RawStreamName>> = {
  meta: { source: META, stream: "ads_insights" },
  google: { source: GOOGLE, stream: "ad_group_ad" },
};
const PAISE_PER_RUPEE = 100;
const MICROS_PER_PAISE = 10_000;
const PURCHASE_ACTIONS = ["purchase", "omni_purchase", "offsite_conversion.fb_pixel_purchase"] as const;
const STATUS_WORDS = new Map<string, string>([
  ["ACTIVE", "live"],
  ["ENABLED", "live"],
  ["PAUSED", "paused"],
  ["REMOVED", "ended"],
  ["DELETED", "ended"],
  ["ARCHIVED", "ended"],
]);

const metric = z
  .union([z.number(), z.string().regex(/^\d+(\.\d+)?$/)])
  .transform(Number)
  .pipe(z.number().nonnegative());
const count = metric.transform(Math.round);
const actionList = z.array(z.object({ action_type: z.string(), value: metric })).default([]);

const metaCampaignSchema = z.object({
  id: providerId,
  name: z.string().min(1),
  objective: z.string().nullable().default(null),
  effective_status: z.string().default("UNKNOWN"),
  daily_budget: count.nullable().default(null),
});
const metaAdSchema = z.object({
  id: providerId,
  campaign_id: providerId,
  creative: z.object({ id: providerId }).nullable().default(null),
});
const metaCreativeSchema = z.object({ id: providerId, url_tags: z.string().nullable().default(null) });
const metaInsightSchema = z.object({
  campaign_id: providerId,
  ad_id: providerId,
  date_start: isoDay,
  spend: rupeesToPaise,
  impressions: count,
  reach: count.nullable().default(null),
  clicks: count,
  actions: actionList,
  action_values: actionList,
});

const googleCampaignSchema = z.object({
  "campaign.id": providerId,
  "campaign.name": z.string().min(1),
  "campaign.status": z.string().default("UNKNOWN"),
  "campaign.advertising_channel_type": z.string().nullable().default(null),
  "campaign.final_url_suffix": z.string().nullable().default(null),
  "campaign_budget.amount_micros": count.nullable().default(null),
  "segments.date": isoDay,
  "metrics.search_budget_lost_impression_share": z.number().min(0).max(1).nullable().default(null),
});
const googleAdSchema = z.object({
  "campaign.id": providerId,
  "ad_group_ad.ad.id": providerId,
  "segments.date": isoDay,
  "metrics.cost_micros": count,
  "metrics.impressions": count,
  "metrics.clicks": count,
  "metrics.conversions": metric,
  "metrics.conversions_value": metric,
});

type CampaignRow = {
  readonly platform: AdPlatform;
  readonly campaignId: string;
  readonly name: string;
  readonly objective: string | null;
  readonly status: string;
  readonly dailyBudgetPaise: number | null;
  readonly utmCampaign: string | null;
};

function parseAll<T>(rows: readonly RawRow[], schema: z.ZodType<T>): T[] {
  return rows.map((row) => schema.parse(row.data));
}

function utmCampaignOf(tags: string | null): string | null {
  const value = tags === null ? null : new URLSearchParams(tags.replace(/^\?/, "")).get("utm_campaign");
  return value === null || value.includes("{") ? null : value;
}

function statusWord(status: string): string {
  return STATUS_WORDS.get(status.toUpperCase()) ?? status.toLowerCase();
}

function purchases(actions: z.infer<typeof actionList>): number {
  const found = PURCHASE_ACTIONS.map((type) => actions.find((action) => action.action_type === type)).find(
    (action) => action !== undefined,
  );
  return found?.value ?? 0;
}

async function collect<T>(scope: RefreshScope, stream: { source: string; stream: string }, schema: z.ZodType<T>) {
  const out: T[] = [];
  await eachRawBatch(scope.db, { slug: scope.clientId, name: stream }, (rows) => {
    out.push(...parseAll(rows, schema));
    return Promise.resolve();
  });
  return out;
}

async function upsertCampaigns(scope: RefreshScope, rows: readonly CampaignRow[]): Promise<void> {
  const valid = lastByKey(
    rows.filter((row) => isBoundedId(row.campaignId)),
    (row) => `${row.platform}|${row.campaignId}`,
  );
  if (valid.length === 0) return;
  const { campaigns } = scope.tables;
  await scope.db
    .insert(campaigns)
    .values(valid.map((row) => ({ ...row, couponCode: null })))
    .onConflictDoUpdate({
      target: [campaigns.platform, campaigns.campaignId],
      set: excludedSet(campaigns, ["platform", "campaignId", "couponCode"]),
    });
}

async function upsertAdDaily(scope: RefreshScope, rows: readonly (typeof scope.tables.adDaily.$inferInsert)[]) {
  const valid = lastByKey(
    rows.filter((row) => isBoundedId(row.campaignId) && isBoundedId(row.adId)),
    (row) => `${row.platform}|${row.campaignId}|${row.adId}|${row.date}`,
  );
  if (valid.length === 0) return;
  const { adDaily } = scope.tables;
  await scope.db
    .insert(adDaily)
    .values(valid)
    .onConflictDoUpdate({
      target: [adDaily.platform, adDaily.campaignId, adDaily.adId, adDaily.date],
      set: excludedSet(adDaily, ["platform", "campaignId", "adId", "date"]),
    });
}

async function refreshMeta(scope: RefreshScope): Promise<RawRead> {
  const [campaigns, ads, creatives] = await Promise.all([
    collect(scope, { source: META, stream: "campaigns" }, metaCampaignSchema),
    collect(scope, { source: META, stream: "ads" }, metaAdSchema),
    collect(scope, { source: META, stream: "ad_creatives" }, metaCreativeSchema),
  ]);
  const tagsOf = new Map(creatives.map((creative) => [creative.id, utmCampaignOf(creative.url_tags)]));
  const utmOf = new Map<string, string>();
  for (const ad of ads) {
    const utm = tagsOf.get(ad.creative?.id ?? "");
    if (utm !== undefined && utm !== null && !utmOf.has(ad.campaign_id)) utmOf.set(ad.campaign_id, utm);
  }
  await upsertCampaigns(
    scope,
    campaigns.map((campaign) => ({
      platform: "meta",
      campaignId: campaign.id,
      name: campaign.name,
      objective: campaign.objective,
      status: statusWord(campaign.effective_status),
      dailyBudgetPaise: campaign.daily_budget,
      utmCampaign: utmOf.get(campaign.id) ?? null,
    })),
  );
  return eachRawBatch(scope.db, { slug: scope.clientId, name: AD_DAY_STREAMS.meta }, (rows) =>
    upsertAdDaily(
      scope,
      parseAll(rows, metaInsightSchema).map((row) => ({
        platform: "meta",
        campaignId: row.campaign_id,
        adId: row.ad_id,
        date: row.date_start,
        spendPaise: row.spend,
        impressions: row.impressions,
        reach: row.reach,
        clicks: row.clicks,
        platformOrders: purchases(row.actions),
        platformRevenuePaise: Math.round(purchases(row.action_values) * PAISE_PER_RUPEE),
        impressionShareLostBudget: null,
      })),
    ),
  );
}

async function refreshGoogle(scope: RefreshScope): Promise<RawRead> {
  const campaignDays = await collect(scope, { source: GOOGLE, stream: "campaign" }, googleCampaignSchema);
  const lostShare = new Map(
    campaignDays.map((row) => [
      `${row["campaign.id"]}|${row["segments.date"]}`,
      row["metrics.search_budget_lost_impression_share"],
    ]),
  );
  const latest = lastByKey(
    campaignDays.toSorted((left, right) => left["segments.date"].localeCompare(right["segments.date"])),
    (row) => row["campaign.id"],
  );
  await upsertCampaigns(
    scope,
    latest.map((row) => {
      const micros = row["campaign_budget.amount_micros"];
      return {
        platform: "google",
        campaignId: row["campaign.id"],
        name: row["campaign.name"],
        objective: row["campaign.advertising_channel_type"],
        status: statusWord(row["campaign.status"]),
        dailyBudgetPaise: micros === null ? null : Math.round(micros / MICROS_PER_PAISE),
        utmCampaign: utmCampaignOf(row["campaign.final_url_suffix"]),
      };
    }),
  );
  return eachRawBatch(scope.db, { slug: scope.clientId, name: AD_DAY_STREAMS.google }, (rows) =>
    upsertAdDaily(
      scope,
      parseAll(rows, googleAdSchema).map((row) => ({
        platform: "google",
        campaignId: row["campaign.id"],
        adId: row["ad_group_ad.ad.id"],
        date: row["segments.date"],
        spendPaise: Math.round(row["metrics.cost_micros"] / MICROS_PER_PAISE),
        impressions: row["metrics.impressions"],
        reach: null,
        clicks: row["metrics.clicks"],
        platformOrders: row["metrics.conversions"],
        platformRevenuePaise: Math.round(row["metrics.conversions_value"] * PAISE_PER_RUPEE),
        impressionShareLostBudget: lostShare.get(`${row["campaign.id"]}|${row["segments.date"]}`) ?? null,
      })),
    ),
  );
}

export async function refreshAds(scope: RefreshScope): Promise<{ readonly meta: RawRead; readonly google: RawRead }> {
  const meta = await refreshMeta(scope);
  const google = await refreshGoogle(scope);
  return { meta, google };
}

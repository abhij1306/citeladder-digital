import { chunksOf, LIMITS, type AdPlatform } from "@citeladder/core";
import { sql } from "drizzle-orm";
import { z } from "zod";
import {
  metaCreativeContent,
  metaCreativeContentShape,
  type CreativeContent,
  type RawRead,
  type RawRow,
  type RawStreamName,
} from "@citeladder/ingest";
import { refreshStreams, type StreamReader } from "./raw-reads.ts";
import type { RefreshScope } from "./shopify.ts";
import {
  excludedSet,
  isBoundedId,
  isoDay,
  lastByKey,
  providerId,
  rowChanges,
  rupeesToPaise,
  clippedBytes,
} from "./values.ts";

const META = "facebook_marketing";
const GOOGLE = "google_ads";
export const AD_DAY_STREAMS: Readonly<Record<AdPlatform, RawStreamName>> = {
  meta: { source: META, stream: "ads_insights" },
  google: { source: GOOGLE, stream: "ad_group_ad" },
};
const META_CAMPAIGNS = { source: META, stream: "campaigns" };
const META_ADS = { source: META, stream: "ads" };
const META_CREATIVES = { source: META, stream: "ad_creatives" };
const GOOGLE_CAMPAIGN_DAYS = { source: GOOGLE, stream: "campaign" };
const PAISE_PER_RUPEE = 100;
const MICROS_PER_PAISE = 10_000;
const PURCHASE_ACTIONS = ["purchase", "omni_purchase", "offsite_conversion.fb_pixel_purchase"] as const;
const LEAD_ACTIONS = ["lead"] as const;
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
const metaCreativeSchema = z.object({
  id: providerId,
  name: z.string().nullable().default(null),
  ...metaCreativeContentShape,
  url_tags: z.string().nullable().default(null),
});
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
  "ad_group_ad.ad.name": z.string().nullable().default(null),
  "segments.date": isoDay,
  "metrics.cost_micros": count,
  "metrics.impressions": count,
  "metrics.clicks": count,
  "metrics.conversions": metric,
  "metrics.conversions_value": metric,
});

const GOOGLE_FORMATS = new Map<string, string>([
  ["VIDEO", "Video"],
  ["SHOPPING", "Shopping"],
  ["SEARCH", "Search"],
  ["DISPLAY", "Display"],
  ["PERFORMANCE_MAX", "Performance Max"],
]);

const UNKNOWN_CONTENT: CreativeContent = { format: "Ad", title: null, body: null };

type CreativeLink = {
  readonly platform: AdPlatform;
  readonly adId: string;
  readonly creativeId: string;
  readonly name: string;
  readonly content: CreativeContent;
};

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

function googleContent(channel: string | null): CreativeContent {
  const format = channel === null ? "Ad" : (GOOGLE_FORMATS.get(channel.toUpperCase()) ?? channel.toLowerCase());
  return { format, title: null, body: null };
}

function statusWord(status: string): string {
  return STATUS_WORDS.get(status.toUpperCase()) ?? status.toLowerCase();
}

function firstAction(actions: z.infer<typeof actionList>, types: readonly string[]): number {
  const found = types
    .map((type) => actions.find((action) => action.action_type === type))
    .find((action) => action !== undefined);
  return found?.value ?? 0;
}

async function collect<T>(read: StreamReader, stream: RawStreamName, schema: z.ZodType<T>) {
  const out: T[] = [];
  await read.whole(stream, (rows) => {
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
  const set = excludedSet(campaigns, ["platform", "campaignId", "couponCode"]);
  await scope.db
    .insert(campaigns)
    .values(valid.map((row) => ({ ...row, couponCode: null })))
    .onConflictDoUpdate({
      target: [campaigns.platform, campaigns.campaignId],
      set,
      setWhere: rowChanges(campaigns, set),
    });
}

async function upsertAdDaily(scope: RefreshScope, rows: readonly (typeof scope.tables.adDaily.$inferInsert)[]) {
  const valid = lastByKey(
    rows.filter((row) => isBoundedId(row.campaignId) && isBoundedId(row.adId)),
    (row) => `${row.platform}|${row.campaignId}|${row.adId}|${row.date}`,
  );
  if (valid.length === 0) return;
  const { adDaily } = scope.tables;
  const set = excludedSet(adDaily, ["platform", "campaignId", "adId", "date"]);
  await scope.db
    .insert(adDaily)
    .values(valid)
    .onConflictDoUpdate({
      target: [adDaily.platform, adDaily.campaignId, adDaily.adId, adDaily.date],
      set,
      setWhere: rowChanges(adDaily, set),
    });
}

function nameOr(name: string | null | undefined, id: string): string {
  const trimmed = name?.trim();
  return trimmed === undefined || trimmed === "" ? id : trimmed;
}

async function refreshCreatives(scope: RefreshScope, links: readonly CreativeLink[]): Promise<void> {
  const valid = links.filter((link) => isBoundedId(link.adId) && isBoundedId(link.creativeId));
  if (valid.length === 0) return;
  const { creatives, creativeAds, creativeDaily, adDaily } = scope.tables;
  const rows = lastByKey(valid, (link) => `${link.platform}|${link.creativeId}`).map((link) => ({
    platform: link.platform,
    creativeId: link.creativeId,
    name: link.name,
    format: link.content.format,
    title: clippedBytes(link.content.title, LIMITS.externalTextBytes),
    body: clippedBytes(link.content.body, LIMITS.externalTextBytes),
    channel: link.platform === "meta" ? ("meta_ads" as const) : ("google_ads" as const),
  }));
  const set = excludedSet(creatives, ["platform", "creativeId", "firstSeen", "assetUrl"]);
  await Promise.all(
    chunksOf(rows).map((chunk) =>
      scope.db
        .insert(creatives)
        .values(chunk)
        .onConflictDoUpdate({
          target: [creatives.platform, creatives.creativeId],
          set,
          setWhere: rowChanges(creatives, set),
        }),
    ),
  );
  const ads = lastByKey(valid, (link) => `${link.platform}|${link.adId}`);
  await Promise.all(
    chunksOf(ads).map((chunk) =>
      scope.db
        .insert(creativeAds)
        .values(chunk.map(({ platform, adId, creativeId }) => ({ platform, adId, creativeId })))
        .onConflictDoUpdate({
          target: [creativeAds.platform, creativeAds.adId],
          set: { creativeId: sql`excluded.creative_id`, changedOn: sql`current_date` },
          setWhere: sql`${creativeAds.creativeId} <> excluded.creative_id`,
        }),
    ),
  );
  const pairs = JSON.stringify(
    ads.map((link) => ({ platform: link.platform, ad_id: link.adId, creative_id: link.creativeId })),
  );
  await scope.db.execute(sql`
    with m as (
      select * from jsonb_to_recordset(${pairs}::jsonb) as r (platform text, ad_id text, creative_id text)
    ),
    days as materialized (
      select d.platform, m.creative_id, d.date, sum(d.spend_paise) as spend_paise, sum(d.impressions) as impressions,
        sum(d.clicks) as clicks, least(1, sum(d.clicks)::double precision / nullif(sum(d.impressions), 0)) as ctr
      from ${adDaily} d
      join m on m.platform = d.platform and m.ad_id = d.ad_id
      group by d.platform, m.creative_id, d.date
    ),
    written as (
      insert into ${creativeDaily} as c (platform, creative_id, date, spend_paise, impressions, clicks, ctr)
      select * from days
      on conflict (platform, creative_id, date) do update set spend_paise = excluded.spend_paise,
        impressions = excluded.impressions, clicks = excluded.clicks, ctr = excluded.ctr
      where (c.spend_paise, c.impressions, c.clicks, c.ctr)
        is distinct from (excluded.spend_paise, excluded.impressions, excluded.clicks, excluded.ctr)
    )
    delete from ${creativeDaily} c
    where c.platform in (select platform from m)
      and not exists (
        select 1 from days d where d.platform = c.platform and d.creative_id = c.creative_id and d.date = c.date
      )`);
}

async function writeMeta(scope: RefreshScope, read: StreamReader): Promise<RawRead> {
  const [campaigns, adVersions, creatives] = await Promise.all([
    collect(read, META_CAMPAIGNS, metaCampaignSchema),
    collect(read, META_ADS, metaAdSchema),
    collect(read, META_CREATIVES, metaCreativeSchema),
  ]);
  const ads = lastByKey(adVersions, (ad) => ad.id);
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
  const creativeOf = new Map(creatives.map((creative) => [creative.id, creative]));
  const days = await read.fresh(AD_DAY_STREAMS.meta, (rows) =>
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
        platformOrders: firstAction(row.actions, PURCHASE_ACTIONS),
        platformRevenuePaise: Math.round(firstAction(row.action_values, PURCHASE_ACTIONS) * PAISE_PER_RUPEE),
        platformLeads: firstAction(row.actions, LEAD_ACTIONS),
        impressionShareLostBudget: null,
      })),
    ),
  );
  await refreshCreatives(
    scope,
    ads.flatMap((ad) => {
      if (ad.creative === null) return [];
      const creative = creativeOf.get(ad.creative.id);
      return [
        {
          platform: "meta" as const,
          adId: ad.id,
          creativeId: ad.creative.id,
          name: nameOr(creative?.name, ad.creative.id),
          content: creative === undefined ? UNKNOWN_CONTENT : metaCreativeContent(creative),
        },
      ];
    }),
  );
  return days;
}

async function writeGoogle(scope: RefreshScope, read: StreamReader): Promise<RawRead> {
  const campaignDays = await collect(read, GOOGLE_CAMPAIGN_DAYS, googleCampaignSchema);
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
  const kindOf = new Map(latest.map((row) => [row["campaign.id"], row["campaign.advertising_channel_type"]]));
  const links = new Map<string, CreativeLink>();
  const days = await read.whole(AD_DAY_STREAMS.google, (rows) => {
    const parsed = parseAll(rows, googleAdSchema);
    for (const row of parsed) {
      const adId = row["ad_group_ad.ad.id"];
      const name = nameOr(row["ad_group_ad.ad.name"], adId);
      links.set(adId, {
        platform: "google",
        adId,
        creativeId: adId,
        name,
        content: googleContent(kindOf.get(row["campaign.id"]) ?? null),
      });
    }
    return upsertAdDaily(
      scope,
      parsed.map((row) => ({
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
        platformLeads: null,
        impressionShareLostBudget: lostShare.get(`${row["campaign.id"]}|${row["segments.date"]}`) ?? null,
      })),
    );
  });
  await refreshCreatives(scope, [...links.values()]);
  return days;
}

export async function refreshAds(scope: RefreshScope): Promise<{ readonly meta: RawRead; readonly google: RawRead }> {
  const meta = await refreshStreams(
    scope,
    { records: AD_DAY_STREAMS.meta, lookups: [META_CAMPAIGNS, META_ADS, META_CREATIVES] },
    (read) => writeMeta(scope, read),
  );
  const google = await refreshStreams(
    scope,
    { records: AD_DAY_STREAMS.google, lookups: [GOOGLE_CAMPAIGN_DAYS] },
    (read) => writeGoogle(scope, read),
  );
  return { meta, google };
}

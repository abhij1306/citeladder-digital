import { memoryLedger, requestJson } from "@citeladder/adapters/kit";
import { accountPath, listEdge, metaAdsTargetFromEnv, type MetaAdsConfig } from "@citeladder/adapters/meta-ads";
import { cappedRows, dayBefore, LIMITS, toolRatio, windowSplitDate, type ToolWindow } from "@citeladder/core";
import { z } from "zod";
import { byKey, definePlatform, requireSettings, type ConnectContext } from "./host.ts";
import type { Settings } from "./settings.ts";

const PAGE_SIZE = "500";
const PURCHASE_TYPES = ["omni_purchase", "purchase"];

const minor = z.string().regex(/^\d+$/).transform(Number);
const count = z.union([z.string(), z.number()]).transform(Number);
const rupeesToPaise = z.string().transform((value) => Math.round(Number(value) * 100));
const actionList = z.array(z.object({ action_type: z.string(), value: z.string() })).optional();

const campaignSchema = z.object({
  id: z.string(),
  name: z.string().optional(),
  status: z.string().optional(),
  objective: z.string().optional(),
  daily_budget: minor.optional(),
});
const adsetSchema = z.object({ id: z.string(), campaign_id: z.string(), daily_budget: minor.optional() });
const adSchema = z.object({ id: z.string(), creative: z.object({ id: z.string() }).optional() });
const creativeSchema = z.object({ id: z.string(), name: z.string().optional(), object_type: z.string().optional() });
const insightSchema = z.object({
  campaign_id: z.string().optional(),
  ad_id: z.string().optional(),
  spend: rupeesToPaise.default(0),
  impressions: count.default(0),
  clicks: count.default(0),
  actions: actionList,
  action_values: actionList,
});
type Insight = z.infer<typeof insightSchema>;
const insightPage = z.object({
  data: z.array(insightSchema),
  paging: z.object({ cursors: z.object({ after: z.string() }).optional(), next: z.string().optional() }).optional(),
});

function connect(env: Settings, context: ConnectContext) {
  const suffix = context.clientId.toUpperCase();
  const token = `META_ACCESS_TOKEN_${suffix}`;
  const account = `META_AD_ACCOUNT_${suffix}`;
  const settings = requireSettings({
    META_GRAPH_BASE_URL: env["META_GRAPH_BASE_URL"],
    [token]: env[token],
    [account]: env[account],
  });
  const target = metaAdsTargetFromEnv(env, { clientSlug: context.clientId, settings: context.http });
  if (target === null) return { kind: "not_connected" as const, missing: settings.missing };
  return { kind: "connected" as const, target: { ...target, ledger: memoryLedger() } };
}

async function insights(
  cfg: MetaAdsConfig,
  query: { readonly level: "campaign" | "ad"; readonly since: string; readonly until: string },
): Promise<Insight[]> {
  if (query.since > query.until) return [];
  const fields = `${query.level}_id,spend,impressions,clicks,actions,action_values`;
  const page = async (after: string | null, rows: readonly Insight[], pages: number): Promise<Insight[]> => {
    const response = await requestJson(cfg.http, {
      method: "GET",
      path: accountPath(cfg, "insights"),
      query: [
        ["level", query.level],
        ["time_range", JSON.stringify({ since: query.since, until: query.until })],
        ["fields", fields],
        ["limit", PAGE_SIZE],
        ...(after === null ? [] : [["after", after] as const]),
      ],
      schema: insightPage,
    });
    const all = [...rows, ...response.data];
    const next = response.paging?.next === undefined ? undefined : response.paging.cursors?.after;
    if (all.length > LIMITS.platformReadRows)
      throw new Error(`Meta returned more than ${LIMITS.platformReadRows} rows`);
    if (next === undefined || pages >= LIMITS.engineListPages) return all;
    return page(next, all, pages + 1);
  };
  return page(null, [], 1);
}

function actionTotal(list: Insight["actions"], parse: (value: string) => number): number {
  const entries = list ?? [];
  const type = PURCHASE_TYPES.find((name) => entries.some((entry) => entry.action_type === name));
  return entries.filter((entry) => entry.action_type === type).reduce((sum, entry) => sum + parse(entry.value), 0);
}

function sumOf(rows: readonly Insight[], pick: (row: Insight) => number): number {
  return rows.reduce((total, row) => total + pick(row), 0);
}

function ctr(rows: readonly Insight[]): number | null {
  return toolRatio(
    sumOf(rows, (row) => row.clicks),
    sumOf(rows, (row) => row.impressions),
  );
}

function whole(window: ToolWindow) {
  return { since: window.start_date, until: window.end_date };
}

export const metaAdsPlatform = definePlatform<MetaAdsConfig>({
  kind: "meta_ads",
  label: "Meta Ads",
  connect,
  register: (register) => {
    register("meta_ads.campaign_insights", async (cfg, input) => {
      const [campaigns, adsets, rows] = await Promise.all([
        listEdge(cfg, { edge: "campaigns", fields: "id,name,status,objective,daily_budget", schema: campaignSchema }),
        listEdge(cfg, { edge: "adsets", fields: "id,campaign_id,daily_budget", schema: adsetSchema }),
        insights(cfg, { level: "campaign", ...whole(input) }),
      ]);
      const byCampaign = byKey(rows, (row) => row.campaign_id ?? "");
      const adsetsOf = byKey(adsets, (adset) => adset.campaign_id);
      const result = campaigns
        .map((campaign) => {
          const own = byCampaign.get(campaign.id) ?? [];
          return {
            campaign_id: campaign.id,
            name: campaign.name ?? null,
            status: campaign.status ?? null,
            objective: campaign.objective ?? null,
            daily_budget_paise:
              campaign.daily_budget ??
              (adsetsOf.get(campaign.id) ?? []).reduce((sum, a) => sum + (a.daily_budget ?? 0), 0),
            spend_paise: sumOf(own, (row) => row.spend),
            impressions: sumOf(own, (row) => row.impressions),
            clicks: sumOf(own, (row) => row.clicks),
            purchases: sumOf(own, (row) => actionTotal(row.actions, Number)),
            purchase_value_paise: sumOf(own, (row) =>
              actionTotal(row.action_values, (value) => Math.round(Number(value) * 100)),
            ),
          };
        })
        .toSorted((a, b) => b.spend_paise - a.spend_paise);
      const page = cappedRows(result, input.limit);
      return { campaigns: page.rows, total_rows: page.total_rows, truncated: page.truncated };
    });

    register("meta_ads.creative_insights", async (cfg, input) => {
      const split = windowSplitDate(input);
      const [ads, creatives, rows, first, second] = await Promise.all([
        listEdge(cfg, { edge: "ads", fields: "id,creative", schema: adSchema }),
        listEdge(cfg, { edge: "adcreatives", fields: "id,name,object_type", schema: creativeSchema }),
        insights(cfg, { level: "ad", ...whole(input) }),
        insights(cfg, { level: "ad", since: input.start_date, until: dayBefore(split) }),
        insights(cfg, { level: "ad", since: split, until: input.end_date }),
      ]);
      const creativeOf = new Map(ads.map((ad) => [ad.id, ad.creative?.id ?? ""]));
      const group = (list: readonly Insight[]) => byKey(list, (row) => creativeOf.get(row.ad_id ?? "") ?? "");
      const [all, early, late] = [group(rows), group(first), group(second)];
      const totalSpend = sumOf(rows, (row) => row.spend);
      const result = creatives
        .map((creative) => {
          const own = all.get(creative.id) ?? [];
          const spend = sumOf(own, (row) => row.spend);
          return {
            creative_id: creative.id,
            name: creative.name ?? null,
            object_type: creative.object_type ?? null,
            spend_paise: spend,
            spend_share: toolRatio(spend, totalSpend),
            impressions: sumOf(own, (row) => row.impressions),
            clicks: sumOf(own, (row) => row.clicks),
            ctr: ctr(own),
            ctr_first_half: ctr(early.get(creative.id) ?? []),
            ctr_second_half: ctr(late.get(creative.id) ?? []),
          };
        })
        .toSorted((a, b) => b.spend_paise - a.spend_paise);
      const page = cappedRows(result, input.limit);
      return { split_date: split, creatives: page.rows, total_rows: page.total_rows, truncated: page.truncated };
    });
  },
});

import {
  cappedRows as capped,
  LIMITS,
  PLATFORM_TOOL_ANNOTATIONS,
  PLATFORM_TOOLS,
  toolRatio as ratio,
  windowError,
  windowSplitDate as midpoint,
  type PlatformMcpServer,
  type PlatformToolInput,
  type PlatformToolName,
  type ToolWindow as Window,
} from "@citeladder/core";
import { McpServer, type CallToolResult } from "@modelcontextprotocol/server";
import type { MockDataset } from "../dataset.ts";
import { sumBy } from "../platform.ts";

function result(data: Record<string, unknown>): CallToolResult {
  return { content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data };
}

function failure(error: string): CallToolResult {
  return { ...result({ error }), isError: true };
}

function register<N extends PlatformToolName>(
  server: McpServer,
  name: N,
  handler: (input: PlatformToolInput<N>) => CallToolResult,
): void {
  server.registerTool(
    name,
    {
      description: PLATFORM_TOOLS[name].description,
      inputSchema: PLATFORM_TOOLS[name].inputSchema,
      annotations: PLATFORM_TOOL_ANNOTATIONS,
    },
    handler,
  );
}

function withWindow<T extends Window>(handler: (input: T) => Record<string, unknown>) {
  return (input: T): CallToolResult => {
    const error = windowError(input);
    return error === undefined
      ? result({ window: { start_date: input.start_date, end_date: input.end_date }, ...handler(input) })
      : failure(error);
  };
}

function inWindow(window: Window) {
  return (row: { readonly date: string }) => row.date >= window.start_date && row.date <= window.end_date;
}

function groupBy<T>(rows: readonly T[], key: (row: T) => string): ReadonlyMap<string, readonly T[]> {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const id = key(row);
    const group = groups.get(id);
    if (group === undefined) groups.set(id, [row]);
    else group.push(row);
  }
  return groups;
}

function registerGoogleAds(server: McpServer, data: MockDataset): void {
  const ads = data.googleAds;
  const campaignOf = new Map(ads.ads.map((ad) => [ad.id, ad.campaignId]));

  register(
    server,
    "google_ads.campaign_performance",
    withWindow((input) => {
      const daily = groupBy(ads.adDaily.filter(inWindow(input)), (row) => campaignOf.get(row.adId) ?? "");
      const campaigns = ads.campaigns.map((campaign) => {
        const rows = daily.get(campaign.id) ?? [];
        return {
          campaign_id: campaign.id,
          name: campaign.name,
          status: campaign.status,
          channel_type: campaign.channelType,
          daily_budget_paise: campaign.dailyBudgetPaise,
          spend_paise: sumBy(rows, (row) => row.spendPaise),
          impressions: sumBy(rows, (row) => row.impressions),
          clicks: sumBy(rows, (row) => row.clicks),
          conversions: sumBy(rows, (row) => row.conversions),
          conversions_value_paise: sumBy(rows, (row) => row.conversionsValuePaise),
        };
      });
      const page = capped(campaigns, input.limit);
      return { campaigns: page.rows, total_rows: page.total_rows, truncated: page.truncated };
    }),
  );

  register(
    server,
    "google_ads.impression_share",
    withWindow((input) => {
      const days = groupBy(ads.campaignDaily.filter(inWindow(input)), (row) => row.campaignId);
      const campaigns = ads.campaigns
        .filter((campaign) => input.campaign_id === undefined || campaign.id === input.campaign_id)
        .map((campaign) => {
          const rows = days.get(campaign.id) ?? [];
          return {
            campaign_id: campaign.id,
            name: campaign.name,
            lost_budget: ratio(
              sumBy(rows, (row) => row.budgetLostImpressionShare),
              rows.length,
            ),
            days_measured: rows.length,
          };
        });
      const page = capped(campaigns, input.limit);
      return { campaigns: page.rows, total_rows: page.total_rows, truncated: page.truncated };
    }),
  );

  register(
    server,
    "google_ads.search_terms",
    withWindow((input) => {
      const rows = ads.searchTerms.filter(
        (row) => inWindow(input)(row) && (input.campaign_id === undefined || row.campaignId === input.campaign_id),
      );
      const terms = [...groupBy(rows, (row) => `${row.campaignId}\u0000${row.searchTerm}`).values()]
        .map((group) => ({
          campaign_id: group[0]?.campaignId,
          search_term: group[0]?.searchTerm,
          impressions: sumBy(group, (row) => row.impressions),
          clicks: sumBy(group, (row) => row.clicks),
          spend_paise: sumBy(group, (row) => row.spendPaise),
          conversions: sumBy(group, (row) => row.conversions),
        }))
        .toSorted((a, b) => b.spend_paise - a.spend_paise);
      const page = capped(terms, input.limit);
      return { terms: page.rows, total_rows: page.total_rows, truncated: page.truncated };
    }),
  );
}

function registerMetaAds(server: McpServer, data: MockDataset): void {
  const meta = data.meta;
  const adById = new Map(meta.ads.map((ad) => [ad.id, ad]));

  register(
    server,
    "meta_ads.campaign_insights",
    withWindow((input) => {
      const insights = groupBy(meta.insights.filter(inWindow(input)), (row) => adById.get(row.adId)?.campaignId ?? "");
      const campaigns = meta.campaigns.map((campaign) => {
        const rows = insights.get(campaign.id) ?? [];
        const adsetBudgets = meta.adsets.filter((adset) => adset.campaignId === campaign.id);
        return {
          campaign_id: campaign.id,
          name: campaign.name,
          status: campaign.status,
          objective: campaign.objective,
          daily_budget_paise: campaign.dailyBudgetPaise ?? sumBy(adsetBudgets, (adset) => adset.dailyBudgetPaise ?? 0),
          spend_paise: sumBy(rows, (row) => row.spendPaise),
          impressions: sumBy(rows, (row) => row.impressions),
          clicks: sumBy(rows, (row) => row.clicks),
          purchases: sumBy(rows, (row) => row.purchases),
          purchase_value_paise: sumBy(rows, (row) => row.purchaseValuePaise),
        };
      });
      const page = capped(campaigns, input.limit);
      return { campaigns: page.rows, total_rows: page.total_rows, truncated: page.truncated };
    }),
  );

  register(
    server,
    "meta_ads.creative_insights",
    withWindow((input) => {
      const rows = meta.insights.filter(inWindow(input));
      const split = midpoint(input);
      const totalSpend = sumBy(rows, (row) => row.spendPaise);
      const byCreative = groupBy(rows, (row) => adById.get(row.adId)?.creativeId ?? "");
      const ctr = (group: readonly (typeof rows)[number][]) =>
        ratio(
          sumBy(group, (row) => row.clicks),
          sumBy(group, (row) => row.impressions),
        );
      const creatives = meta.creatives
        .map((creative) => {
          const group = byCreative.get(creative.id) ?? [];
          const spend = sumBy(group, (row) => row.spendPaise);
          return {
            creative_id: creative.id,
            name: creative.name,
            object_type: creative.objectType,
            spend_paise: spend,
            spend_share: ratio(spend, totalSpend),
            impressions: sumBy(group, (row) => row.impressions),
            clicks: sumBy(group, (row) => row.clicks),
            ctr: ctr(group),
            ctr_first_half: ctr(group.filter((row) => row.date < split)),
            ctr_second_half: ctr(group.filter((row) => row.date >= split)),
          };
        })
        .toSorted((a, b) => b.spend_paise - a.spend_paise);
      const page = capped(creatives, input.limit);
      return { split_date: split, creatives: page.rows, total_rows: page.total_rows, truncated: page.truncated };
    }),
  );
}

function registerGa4(server: McpServer, data: MockDataset): void {
  const daily = data.ga4.daily;
  const totals = (group: readonly (typeof daily)[number][]) => ({
    sessions: sumBy(group, (row) => row.sessions),
    ecommerce_purchases: sumBy(group, (row) => row.ecommercePurchases),
  });

  register(
    server,
    "ga4.sessions_by_source",
    withWindow((input) => {
      const groups = groupBy(daily.filter(inWindow(input)), (row) =>
        JSON.stringify([row.sessionSource, row.sessionMedium]),
      );
      const sources = [...groups.entries()]
        .map(([, group]) => ({
          source: group[0]?.sessionSource,
          medium: group[0]?.sessionMedium,
          ...totals(group),
        }))
        .toSorted((a, b) => b.sessions - a.sessions);
      const page = capped(sources, input.limit);
      return { sources: page.rows, total_rows: page.total_rows, truncated: page.truncated };
    }),
  );

  register(
    server,
    "ga4.landing_pages",
    withWindow((input) => {
      const groups = groupBy(daily.filter(inWindow(input)), (row) => row.landingPage);
      const pages = [...groups.entries()]
        .map(([landingPage, group]) => ({ landing_page: landingPage, ...totals(group) }))
        .toSorted((a, b) => b.sessions - a.sessions);
      const page = capped(pages, input.limit);
      return { landing_pages: page.rows, total_rows: page.total_rows, truncated: page.truncated };
    }),
  );
}

function registerCiteladder(server: McpServer, data: MockDataset): void {
  const runs = data.citeladder.runs.toSorted((a, b) => b.week.localeCompare(a.week));
  const withRun =
    <T extends { readonly week?: string | undefined }>(
      handler: (run: (typeof runs)[number], input: T) => Record<string, unknown>,
    ) =>
    (input: T): CallToolResult => {
      const run = input.week === undefined ? runs[0] : runs.find((entry) => entry.week === input.week);
      if (run === undefined)
        return failure(
          input.week === undefined ? "no completed CiteLadder run" : `no CiteLadder run for week ${input.week}`,
        );
      return result({ run_id: run.runId, week: run.week, ...handler(run, input) });
    };

  register(
    server,
    "citeladder.visibility",
    withRun((run, input) => {
      const topics = run.topics.map((topic) => ({
        topic: topic.topic,
        mention_rate: topic.mentionRate,
        owned_citation_rate: topic.ownedCitationRate,
        top_competitor: topic.topCompetitor,
        competitor_rate: topic.competitorRate,
      }));
      const page = capped(topics, input.limit);
      return { topics: page.rows, total_rows: page.total_rows, truncated: page.truncated };
    }),
  );

  register(
    server,
    "citeladder.sources",
    withRun((run, input) => {
      const sources = run.sources
        .filter((source) => input.topic === undefined || source.topic === input.topic)
        .map((source) => ({
          topic: source.topic,
          url: source.url,
          domain: source.domain,
          owned: source.owned,
          citations: source.citations,
        }))
        .toSorted((a, b) => b.citations - a.citations);
      const page = capped(sources, input.limit);
      return { sources: page.rows, total_rows: page.total_rows, truncated: page.truncated };
    }),
  );

  register(
    server,
    "citeladder.objections",
    withRun((run, input) => {
      const objections = run.objections.map((objection) => ({
        objection: objection.objection,
        pages: objection.pages,
        example_urls: objection.exampleUrls.slice(0, LIMITS.toolRows),
      }));
      const page = capped(objections, input.limit);
      return { objections: page.rows, total_rows: page.total_rows, truncated: page.truncated };
    }),
  );
}

const REGISTRARS: Readonly<Record<PlatformMcpServer, (server: McpServer, data: MockDataset) => void>> = {
  "google-ads": registerGoogleAds,
  "meta-ads": registerMetaAds,
  ga4: registerGa4,
  citeladder: registerCiteladder,
};

export function createMockMcpServer(name: PlatformMcpServer, data: MockDataset): McpServer {
  const server = new McpServer({ name: `mock-${name}`, version: "1.0.0" });
  REGISTRARS[name](server, data);
  return server;
}

import { LIMITS } from "@citeladder/core";
import { McpServer, type CallToolResult } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { MockDataset } from "../dataset.ts";
import { sumBy } from "../platform.ts";

export const MOCK_MCP_SERVERS = ["google-ads", "meta-ads", "ga4", "citeladder"] as const;
export type MockMcpServer = (typeof MOCK_MCP_SERVERS)[number];

const DAY_MS = 86_400_000;
const READ_ONLY = { readOnlyHint: true } as const;

const windowShape = {
  start_date: z.iso.date().describe("First day of the window, YYYY-MM-DD, inclusive, in the account time zone"),
  end_date: z.iso.date().describe("Last day of the window, YYYY-MM-DD, inclusive"),
};
const windowInput = z.object(windowShape);
type Window = z.infer<typeof windowInput>;

const limitField = z.number().int().positive().max(LIMITS.toolRows).default(LIMITS.toolRows);
const weekField = z.iso.date().optional().describe("Run week (YYYY-MM-DD); latest completed run when omitted");

function result(data: Record<string, unknown>): CallToolResult {
  return { content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data };
}

function failure(error: string): CallToolResult {
  return { ...result({ error }), isError: true };
}

function windowError(window: Window): string | undefined {
  const days = (Date.parse(window.end_date) - Date.parse(window.start_date)) / DAY_MS + 1;
  if (days < 1) return "start_date must be on or before end_date";
  if (days > LIMITS.periodDaysMax) return `the window may span at most ${LIMITS.periodDaysMax} days`;
  return undefined;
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

function ratio(part: number, whole: number): number | null {
  return whole === 0 ? null : Math.round((part / whole) * 10_000) / 10_000;
}

function capped<T>(rows: readonly T[], limit: number) {
  return { rows: rows.slice(0, limit), total_rows: rows.length, truncated: rows.length > limit };
}

function midpoint(window: Window): string {
  const start = Date.parse(window.start_date);
  const days = (Date.parse(window.end_date) - start) / DAY_MS + 1;
  return new Date(start + Math.floor(days / 2) * DAY_MS).toISOString().slice(0, 10);
}

function registerGoogleAds(server: McpServer, data: MockDataset): void {
  const ads = data.googleAds;
  const campaignOf = new Map(ads.ads.map((ad) => [ad.id, ad.campaignId]));

  server.registerTool(
    "google_ads.campaign_performance",
    {
      description:
        "Google Ads totals per campaign over a window: status, channel, daily budget, spend, impressions, clicks, platform-claimed conversions and conversion value. Money in paise.",
      inputSchema: windowInput.extend({ limit: limitField }),
      annotations: READ_ONLY,
    },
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

  server.registerTool(
    "google_ads.impression_share",
    {
      description:
        "Average search impression share lost to budget (0 to 1) per campaign over a window, with the number of days measured. null means no day was measured.",
      inputSchema: windowInput.extend({ campaign_id: z.string().optional(), limit: limitField }),
      annotations: READ_ONLY,
    },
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

  server.registerTool(
    "google_ads.search_terms",
    {
      description:
        "Search terms over a window, summed per term and campaign, highest spend first. Capped; total_rows says how many exist.",
      inputSchema: windowInput.extend({ campaign_id: z.string().optional(), limit: limitField }),
      annotations: READ_ONLY,
    },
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

  server.registerTool(
    "meta_ads.campaign_insights",
    {
      description:
        "Meta totals per campaign over a window: status, objective, daily budget (campaign, else the sum of its ad sets), spend, impressions, clicks, platform-claimed purchases and purchase value. Money in paise.",
      inputSchema: windowInput.extend({ limit: limitField }),
      annotations: READ_ONLY,
    },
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

  server.registerTool(
    "meta_ads.creative_insights",
    {
      description:
        "Meta totals per creative over a window: spend, its share of all Meta spend in the window, impressions, clicks, CTR, and CTR in the first and second half of the window (split at split_date). Highest spend first.",
      inputSchema: windowInput.extend({ limit: limitField }),
      annotations: READ_ONLY,
    },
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

  server.registerTool(
    "ga4.sessions_by_source",
    {
      description: "GA4 sessions and ecommerce purchases per source / medium over a window, most sessions first.",
      inputSchema: windowInput.extend({ limit: limitField }),
      annotations: READ_ONLY,
    },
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

  server.registerTool(
    "ga4.landing_pages",
    {
      description: "GA4 sessions and ecommerce purchases per landing page over a window, most sessions first.",
      inputSchema: windowInput.extend({ limit: limitField }),
      annotations: READ_ONLY,
    },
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

  server.registerTool(
    "citeladder.visibility",
    {
      description:
        "AI-answer visibility per topic for one weekly run: how often answers mention the brand, cite the brand's own pages, and the top competitor's rate (0 to 1).",
      inputSchema: z.object({ week: weekField, limit: limitField }),
      annotations: READ_ONLY,
    },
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

  server.registerTool(
    "citeladder.sources",
    {
      description: "Pages AI answers cite for one weekly run, optionally for one topic, most cited first.",
      inputSchema: z.object({ week: weekField, topic: z.string().min(1).optional(), limit: limitField }),
      annotations: READ_ONLY,
    },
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

  server.registerTool(
    "citeladder.objections",
    {
      description:
        "Buyer objections found in AI answers for one weekly run, with how many pages raise each and example URLs.",
      inputSchema: z.object({ week: weekField, limit: limitField }),
      annotations: READ_ONLY,
    },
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

const REGISTRARS: Readonly<Record<MockMcpServer, (server: McpServer, data: MockDataset) => void>> = {
  "google-ads": registerGoogleAds,
  "meta-ads": registerMetaAds,
  ga4: registerGa4,
  citeladder: registerCiteladder,
};

export function createMockMcpServer(name: MockMcpServer, data: MockDataset): McpServer {
  const server = new McpServer({ name: `mock-${name}`, version: "1.0.0" });
  REGISTRARS[name](server, data);
  return server;
}

import { z } from "zod";
import { LIMITS } from "./limits.ts";

export const PLATFORM_MCP_SERVERS = ["google-ads", "meta-ads", "ga4", "citeladder"] as const;
export type PlatformMcpServer = (typeof PLATFORM_MCP_SERVERS)[number];

const DAY_MS = 86_400_000;

export const toolWindowInput = z.object({
  start_date: z.iso.date().describe("First day of the window, YYYY-MM-DD, inclusive, in the account time zone"),
  end_date: z.iso.date().describe("Last day of the window, YYYY-MM-DD, inclusive"),
});
export type ToolWindow = z.infer<typeof toolWindowInput>;

const limitField = z.number().int().positive().max(LIMITS.toolRows).default(LIMITS.toolRows);
const weekField = z.iso.date().optional().describe("Run week (YYYY-MM-DD); latest completed run when omitted");
const windowList = toolWindowInput.extend({ limit: limitField });
const campaignList = windowList.extend({ campaign_id: z.string().optional() });
const runList = z.object({ week: weekField, limit: limitField });

const TOOLS = {
  "google_ads.campaign_performance": {
    server: "google-ads",
    description:
      "Google Ads totals per campaign over a window: status, channel, daily budget, spend, impressions, clicks, platform-claimed conversions and conversion value. Money in paise.",
    inputSchema: windowList,
  },
  "google_ads.impression_share": {
    server: "google-ads",
    description:
      "Average search impression share lost to budget (0 to 1) per campaign over a window, with the number of days measured. null means no day was measured.",
    inputSchema: campaignList,
  },
  "google_ads.search_terms": {
    server: "google-ads",
    description:
      "Search terms over a window, summed per term and campaign, highest spend first. Capped; total_rows says how many exist.",
    inputSchema: campaignList,
  },
  "meta_ads.campaign_insights": {
    server: "meta-ads",
    description:
      "Meta totals per campaign over a window: status, objective, daily budget (campaign, else the sum of its ad sets), spend, impressions, clicks, platform-claimed purchases and purchase value. Money in paise.",
    inputSchema: windowList,
  },
  "meta_ads.creative_insights": {
    server: "meta-ads",
    description:
      "Meta totals per creative over a window: spend, its share of all Meta spend in the window, impressions, clicks, CTR, and CTR in the first and second half of the window (split at split_date). Highest spend first.",
    inputSchema: windowList,
  },
  "ga4.sessions_by_source": {
    server: "ga4",
    description: "GA4 sessions and ecommerce purchases per source / medium over a window, most sessions first.",
    inputSchema: windowList,
  },
  "ga4.landing_pages": {
    server: "ga4",
    description: "GA4 sessions and ecommerce purchases per landing page over a window, most sessions first.",
    inputSchema: windowList,
  },
  "citeladder.visibility": {
    server: "citeladder",
    description:
      "AI-answer visibility per topic for one weekly run: how often answers mention the brand, cite the brand's own pages, and the top competitor's rate (0 to 1).",
    inputSchema: runList,
  },
  "citeladder.sources": {
    server: "citeladder",
    description: "Pages AI answers cite for one weekly run, optionally for one topic, most cited first.",
    inputSchema: runList.extend({ topic: z.string().min(1).optional() }),
  },
  "citeladder.objections": {
    server: "citeladder",
    description:
      "Buyer objections found in AI answers for one weekly run, with how many pages raise each and example URLs.",
    inputSchema: runList,
  },
} as const satisfies Record<string, { server: PlatformMcpServer; description: string; inputSchema: z.ZodObject }>;

export type PlatformToolName = keyof typeof TOOLS;
export type PlatformToolInput<N extends PlatformToolName> = z.output<(typeof TOOLS)[N]["inputSchema"]>;
type PlatformTool<N extends PlatformToolName> = {
  readonly server: PlatformMcpServer;
  readonly description: string;
  readonly inputSchema: z.ZodType<PlatformToolInput<N>>;
};

export const PLATFORM_TOOLS: { readonly [N in PlatformToolName]: PlatformTool<N> } = TOOLS;

export const PLATFORM_TOOL_ANNOTATIONS = { readOnlyHint: true } as const;

export function windowError(window: ToolWindow): string | undefined {
  const days = windowDays(window);
  if (days < 1) return "start_date must be on or before end_date";
  if (days > LIMITS.periodDaysMax) return `the window may span at most ${LIMITS.periodDaysMax} days`;
  return undefined;
}

function windowDays(window: ToolWindow): number {
  return (Date.parse(window.end_date) - Date.parse(window.start_date)) / DAY_MS + 1;
}

export function windowSplitDate(window: ToolWindow): string {
  const start = Date.parse(window.start_date);
  return new Date(start + Math.floor(windowDays(window) / 2) * DAY_MS).toISOString().slice(0, 10);
}

export function dayBefore(date: string): string {
  return new Date(Date.parse(date) - DAY_MS).toISOString().slice(0, 10);
}

export function toolRatio(part: number, whole: number): number | null {
  return whole === 0 ? null : Math.round((part / whole) * 10_000) / 10_000;
}

export function cappedRows<T>(rows: readonly T[], limit: number) {
  return { rows: rows.slice(0, limit), total_rows: rows.length, truncated: rows.length > limit };
}

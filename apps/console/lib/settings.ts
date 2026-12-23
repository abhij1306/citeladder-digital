import {
  CHECK_KEYS,
  CONNECTION_KINDS,
  LIMITS,
  type CheckKey,
  type ConnectionKind,
  type ConnectionState,
  type RunStatus,
} from "@citeladder/core";
import { z } from "zod";

export type CheckInfo = { readonly name: string; readonly reads: string };

export const CHECK_INFO: Readonly<Record<CheckKey, CheckInfo>> = {
  revenue_truth: { name: "Revenue truth", reads: "Ad platforms, Shopify orders" },
  profit_by_product: { name: "Profit by product", reads: "Ad spend, margin by channel after fees, stock, returns" },
  feed_audit: {
    name: "Feed and listing audit",
    reads: "Merchant Center, Meta catalog, marketplace listings, Site Health",
  },
  paid_vs_ai_answers: { name: "Paid vs AI answers", reads: "Google search terms, CiteLadder visibility" },
  creative_fatigue: { name: "Creative fatigue", reads: "Creative results on Meta, YouTube, WhatsApp, email" },
  customer_voice_copy: { name: "Customer voice to copy", reads: "CiteLadder Customer voice, page and ad copy" },
  lifecycle_gaps: { name: "Lifecycle gaps", reads: "Shopify orders, opt-ins, flow results" },
  budget_anomalies: { name: "Budget pacing and anomalies", reads: "Daily spend, cost per order, Amazon ACoS" },
  incrementality_plan: { name: "Incrementality plan", reads: "Spend history, sales by state" },
  competitor_ads: { name: "Competitor ads", reads: "Competitor ad library, creative results" },
  marketplace_ads: { name: "Marketplace ads", reads: "Amazon ads, search terms, fees, stock cover" },
  stock_cover: { name: "Stock cover", reads: "Shopify and marketplace stock, sales by channel" },
  lead_truth: { name: "Lead truth", reads: "Ad platforms, the client's own lead records" },
};

export type ConnectionInfo = {
  readonly source: string;
  readonly through: string;
  readonly access: string;
  readonly method: string;
  readonly scopes: readonly string[];
  readonly refLabel: string;
  readonly refHelp: string;
};

export const CONNECTION_INFO: Readonly<Record<ConnectionKind, ConnectionInfo>> = {
  flipkart_seller: {
    source: "Flipkart Seller",
    through: "Flipkart Seller API",
    access: "Read",
    method: "api",
    scopes: ["read"],
    refLabel: "Seller ID",
    refHelp: "From Seller Dashboard, Manage Profile",
  },
  report_upload: {
    source: "Portal reports",
    through: "Report upload",
    access: "Read",
    method: "upload",
    scopes: ["read"],
    refLabel: "Channel",
    refHelp: "blinkit, zepto, instamart, myntra, nykaa or flipkart (ads)",
  },
  shopify: {
    source: "Shopify",
    through: "Airbyte",
    access: "Read",
    method: "airbyte",
    scopes: ["read"],
    refLabel: "Shop domain",
    refHelp: "For example yourstore.myshopify.com",
  },
  google_ads: {
    source: "Google Ads",
    through: "Airbyte + Google Ads MCP",
    access: "Read; assets only",
    method: "airbyte+mcp",
    scopes: ["read", "assets"],
    refLabel: "Customer ID",
    refHelp: "Ten digits, for example 123-456-7890",
  },
  meta_ads: {
    source: "Meta Ads",
    through: "Airbyte + Meta Ads MCP",
    access: "Read and manage",
    method: "airbyte+mcp",
    scopes: ["read", "manage"],
    refLabel: "Ad account ID",
    refHelp: "For example act_1234567890",
  },
  ga4: {
    source: "Google Analytics 4",
    through: "Google Analytics MCP",
    access: "Read",
    method: "mcp",
    scopes: ["read"],
    refLabel: "Property ID",
    refHelp: "Nine digits from GA4 admin",
  },
  citeladder: {
    source: "CiteLadder",
    through: "CiteLadder MCP",
    access: "Read",
    method: "mcp",
    scopes: ["read"],
    refLabel: "Workspace ID",
    refHelp: "From CiteLadder workspace settings",
  },
  whatsapp: {
    source: "WhatsApp Business",
    through: "Chatwoot, Cloud API",
    access: "Send templates",
    method: "engine",
    scopes: ["send_templates"],
    refLabel: "Phone number ID",
    refHelp: "From the WhatsApp Business account",
  },
  chatwoot: {
    source: "Chatwoot inbox",
    through: "Chatwoot",
    access: "Read conversations",
    method: "engine",
    scopes: ["read"],
    refLabel: "Inbox ID",
    refHelp: "From the Chatwoot inbox settings",
  },
  listmonk: {
    source: "Email",
    through: "Listmonk",
    access: "Send",
    method: "engine",
    scopes: ["send"],
    refLabel: "List ID",
    refHelp: "The client's list in Listmonk",
  },
  postiz: {
    source: "Instagram, Pinterest",
    through: "Postiz",
    access: "Publish",
    method: "engine",
    scopes: ["publish"],
    refLabel: "Organisation ID",
    refHelp: "The client's organisation in Postiz",
  },
  twenty: {
    source: "Contacts",
    through: "Twenty",
    access: "Read and write contacts",
    method: "engine",
    scopes: ["read", "write"],
    refLabel: "Workspace ID",
    refHelp: "The client's workspace in Twenty",
  },
  n8n: {
    source: "Flows",
    through: "n8n",
    access: "Run flows",
    method: "engine",
    scopes: ["run"],
    refLabel: "Project tag",
    refHelp: "For example client:yourstore",
  },
  amazon_sp: {
    source: "Amazon Seller Central",
    through: "Selling Partner API",
    access: "Read",
    method: "api",
    scopes: ["read"],
    refLabel: "Seller ID",
    refHelp: "Merchant token from Seller Central, for example A2EXAMPLE123",
  },
  amazon_ads: {
    source: "Amazon Ads",
    through: "Amazon Ads API",
    access: "Read and manage",
    method: "api",
    scopes: ["read", "write"],
    refLabel: "Profile ID",
    refHelp: "Advertising profile of the seller account on Amazon.in, for example 3300000000000001",
  },
};

export const CONNECTION_STATE_WORDS: Readonly<Record<ConnectionState, string>> = {
  healthy: "Healthy",
  attention: "Needs attention",
  off: "Off",
};

export const RUN_STATUS_WORDS: Readonly<Record<RunStatus, string>> = {
  running: "Running",
  ok: "Done",
  failed: "Failed",
  budget_stopped: "Stopped at budget",
};

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const clock = (hour: string, minute: string) => `${hour.padStart(2, "0")}:${minute.padStart(2, "0")}`;
const digits = /^\d{1,2}$/;

export function scheduleLabel(cron: string): string {
  const parts = cron.trim().split(/\s+/);
  const [minute = "", hour = "", day = "", month = "", weekday = ""] = parts;
  if (parts.length !== 5 || !digits.test(minute)) return cron;
  if (hour === "*" && day === "*" && month === "*" && weekday === "*") return "Hourly";
  if (!digits.test(hour)) return cron;
  const at = clock(hour, minute);
  if (day === "*" && month === "*" && weekday === "*") return `Daily ${at}`;
  const dayName = DAYS[Number(weekday) % 7];
  if (day === "*" && month === "*" && digits.test(weekday) && dayName !== undefined) return `Weekly, ${dayName} ${at}`;
  if (day === "1" && month === "*" && weekday === "*") return "Monthly";
  if (day === "1" && month === "1,4,7,10" && weekday === "*") return "Quarterly";
  return cron;
}

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2 });

export function formatUsdMicros(micros: number): string {
  return usd.format(micros / 1_000_000);
}

const yearIn = (instant: Date, timeZone: string) =>
  new Intl.DateTimeFormat("en-IN", { timeZone, year: "numeric" }).format(instant);

export function shortDate(instant: Date, timeZone: string, now: Date = new Date()): string {
  const day = new Intl.DateTimeFormat("en-IN", { timeZone, day: "numeric", month: "short" }).format(instant);
  const year = yearIn(instant, timeZone);
  return year === yearIn(now, timeZone) ? day : `${day} ${year}`;
}

export function shortDateTime(instant: Date, timeZone: string, now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-IN", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(instant);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((entry) => entry.type === type)?.value ?? "";
  return `${shortDate(instant, timeZone, now)}, ${part("hour")}:${part("minute")}`;
}

export const connectionRequestSchema = z.object({
  kind: z.enum(CONNECTION_KINDS),
  externalRef: z
    .string()
    .trim()
    .min(1)
    .refine((value) => new TextEncoder().encode(value).length <= LIMITS.externalIdBytes)
    .refine((value) => !/\p{Cc}/u.test(value)),
});
export type ConnectionRequest = z.output<typeof connectionRequestSchema>;

export const checkChangeSchema = z.object({ enabled: z.boolean() });

export const runRequestSchema = z.object({
  checks: z.array(z.enum(CHECK_KEYS)).min(1).max(CHECK_KEYS.length).optional(),
});

export function settingsPath(clientId: string): string {
  return `/c/${clientId}/settings`;
}

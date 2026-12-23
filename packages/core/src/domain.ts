import { z } from "zod";

export const CLIENT_SLUG_PATTERN = /^[a-z0-9_]{2,32}$/;
export const clientSlugSchema = z.string().regex(CLIENT_SLUG_PATTERN, "client slug must match [a-z0-9_]{2,32}");
export type ClientSlug = z.infer<typeof clientSlugSchema>;

export function clientEnvName({
  prefix,
  clientSlug,
}: {
  readonly prefix: string;
  readonly clientSlug: string;
}): string {
  return `${prefix}_${clientSlug.toUpperCase().replaceAll("-", "_")}`;
}

export const DEFAULT_CURRENCY = "INR";
export const DEMO_CLIENT_SLUG = "demo_home_textiles";
export const DEMO_LEAD_CLIENT_SLUG = "demo_kitchen_studio";
const DEMO_CLIENTS: ReadonlySet<string> = new Set([DEMO_CLIENT_SLUG, DEMO_LEAD_CLIENT_SLUG]);

export function isDemoClient(clientId: string): boolean {
  return DEMO_CLIENTS.has(clientId);
}

export const DEMO_DATA_END = new Date("2026-12-01T00:00:00+05:30");

export const USER_ROLES = ["admin", "marketer"] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const BUSINESS_MODELS = ["ecommerce", "lead_gen"] as const;
export type BusinessModel = (typeof BUSINESS_MODELS)[number];
export const DEFAULT_BUSINESS_MODEL: BusinessModel = "ecommerce";

export const CONNECTION_KINDS = [
  "shopify",
  "google_ads",
  "meta_ads",
  "ga4",
  "citeladder",
  "listmonk",
  "chatwoot",
  "twenty",
  "n8n",
  "postiz",
  "whatsapp",
  "flipkart_seller",
  "report_upload",
  "amazon_sp",
  "amazon_ads",
] as const;
export type ConnectionKind = (typeof CONNECTION_KINDS)[number];

export const CONNECTION_STATES = ["healthy", "attention", "off"] as const;
export type ConnectionState = (typeof CONNECTION_STATES)[number];

export const RUN_STATUSES = ["running", "ok", "failed", "budget_stopped"] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];

export const ALERT_CHANNELS = ["email", "whatsapp"] as const;
export type AlertChannel = (typeof ALERT_CHANNELS)[number];

export const TEAM_MESSAGE_STATES = ["queued", "sending", "sent", "failed"] as const;
export type TeamMessageState = (typeof TEAM_MESSAGE_STATES)[number];

export const PRIORITIES = ["high", "medium", "low"] as const;
export type Priority = (typeof PRIORITIES)[number];

export const CONFIDENCES = ["high", "medium", "low"] as const;
export type Confidence = (typeof CONFIDENCES)[number];

export const IMPACT_KINDS = [
  "revenue",
  "protects_spend",
  "eligibility",
  "visibility",
  "conversion",
  "measurement",
] as const;
export type ImpactKind = (typeof IMPACT_KINDS)[number];

export const ACTION_STATUSES = [
  "to_review",
  "approved",
  "executing",
  "measuring",
  "verified",
  "no_effect",
  "declined",
  "failed",
] as const;
export type ActionStatus = (typeof ACTION_STATUSES)[number];

export const OPEN_ACTION_STATUSES = [
  "to_review",
  "approved",
  "executing",
  "measuring",
] as const satisfies readonly ActionStatus[];

export const ACTION_EVENT_TYPES = [
  "created",
  "approved",
  "edited",
  "declined",
  "executed",
  "execution_failed",
  "measured",
  "note",
] as const;
export type ActionEventType = (typeof ACTION_EVENT_TYPES)[number];

export const CHECK_KEYS = [
  "revenue_truth",
  "profit_by_product",
  "feed_audit",
  "paid_vs_ai_answers",
  "creative_fatigue",
  "customer_voice_copy",
  "lifecycle_gaps",
  "budget_anomalies",
  "incrementality_plan",
  "competitor_ads",
  "marketplace_ads",
  "stock_cover",
  "lead_truth",
] as const;
export type CheckKey = (typeof CHECK_KEYS)[number];

export const SYSTEM_ACTOR = "system";

export const AD_PLATFORMS = ["meta", "google"] as const;
export type AdPlatform = (typeof AD_PLATFORMS)[number];
export const SOURCE_OF_PLATFORM = { meta: "facebook_marketing", google: "google_ads" } as const satisfies Readonly<
  Record<AdPlatform, string>
>;

export const PLATFORMS = ["meta", "google", "whatsapp", "email", "social"] as const;
export type Platform = (typeof PLATFORMS)[number];

export const AIRBYTE_SOURCES = ["shopify", "facebook_marketing", "google_ads"] as const;
export type AirbyteSource = (typeof AIRBYTE_SOURCES)[number];
export type AirbyteRecord = { readonly key: string; readonly data: Readonly<Record<string, unknown>> };
export type AirbyteStream = {
  readonly source: AirbyteSource;
  readonly stream: string;
  readonly records: readonly AirbyteRecord[];
};

export const MARKETPLACE_CHANNELS = ["amazon", "flipkart", "blinkit", "zepto", "instamart", "myntra", "nykaa"] as const;
export type MarketplaceChannel = (typeof MARKETPLACE_CHANNELS)[number];

export const SALES_CHANNELS = ["shopify", ...MARKETPLACE_CHANNELS] as const;
export type SalesChannel = (typeof SALES_CHANNELS)[number];

export const SALES_CHANNEL_NAMES: Readonly<Record<SalesChannel, string>> = {
  shopify: "Shopify",
  amazon: "Amazon",
  flipkart: "Flipkart",
  blinkit: "Blinkit",
  zepto: "Zepto",
  instamart: "Instamart",
  myntra: "Myntra",
  nykaa: "Nykaa",
};

export const MARKETPLACE_AD_PLATFORMS = ["amazon_ads", "flipkart_ads"] as const;
export type MarketplaceAdPlatform = (typeof MARKETPLACE_AD_PLATFORMS)[number];

export const WAREHOUSE_AD_PLATFORMS = [...AD_PLATFORMS, ...MARKETPLACE_AD_PLATFORMS] as const;
export type WarehouseAdPlatform = (typeof WAREHOUSE_AD_PLATFORMS)[number];

export const CAMPAIGN_PLATFORMS = [...PLATFORMS, ...MARKETPLACE_AD_PLATFORMS] as const;
export type CampaignPlatform = (typeof CAMPAIGN_PLATFORMS)[number];

export const CHANNEL_MATCH_STATUSES = ["confirmed", "suggested", "unmatched"] as const;
export type ChannelMatchStatus = (typeof CHANNEL_MATCH_STATUSES)[number];

export const LISTING_STATUSES = ["active", "inactive", "suppressed", "out_of_stock"] as const;
export type ListingStatus = (typeof LISTING_STATUSES)[number];

export const REPORT_IMPORT_STATES = ["imported", "rejected"] as const;
export type ReportImportState = (typeof REPORT_IMPORT_STATES)[number];

export const COST_SOURCES = ["shopify", "sheet"] as const;
export type CostSource = (typeof COST_SOURCES)[number];

export const CHANNELS = ["meta_ads", "google_ads", "whatsapp", "email", "social"] as const;
export type Channel = (typeof CHANNELS)[number];

export const MESSAGING_CHANNELS = ["email", "whatsapp"] as const;
export type MessagingChannel = (typeof MESSAGING_CHANNELS)[number];

export const MATCH_METHODS = ["coupon", "utm", "none"] as const;
export type MatchMethod = (typeof MATCH_METHODS)[number];

export const LANDING_SOURCES = [
  "direct",
  "organic",
  "referral",
  "ai_assistant",
  "email",
  "whatsapp",
  "social",
] as const;
export type LandingSource = (typeof LANDING_SOURCES)[number];

export const CONTACT_KEY_PATTERN = /^[0-9a-f]{64}$/;

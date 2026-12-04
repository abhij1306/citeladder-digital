import {
  isAiAssistantDomain,
  type AdPlatform,
  type Channel,
  type LandingSource,
  type MatchMethod,
  type Platform,
} from "@citeladder/core";

export type MatchCampaign = {
  readonly platform: Platform;
  readonly campaignId: string;
  readonly utmCampaign: string | null;
  readonly couponCode: string | null;
};

export type MatchOrder = {
  readonly discountCodes: readonly string[];
  readonly utmSource: string | null;
  readonly utmMedium: string | null;
  readonly utmCampaign: string | null;
  readonly referrerDomain: string | null;
  readonly financialStatus: string;
  readonly cancelled: boolean;
};

export type Attribution = {
  readonly method: MatchMethod;
  readonly platform: Platform | null;
  readonly channel: Channel | null;
  readonly campaignId: string | null;
  readonly landingSource: LandingSource;
};

export type MatchOutcome =
  { readonly kind: "excluded" } | { readonly kind: "attributed"; readonly attribution: Attribution };

export type CampaignIndex = {
  readonly byCoupon: ReadonlyMap<string, MatchCampaign>;
  readonly byUtm: ReadonlyMap<string, MatchCampaign>;
};

export const EXCLUDED_STATUSES: ReadonlySet<string> = new Set(["refunded", "voided"]);
const PAID_MEDIUMS = new Set(["cpc", "ppc", "paid", "paid_social", "paidsocial", "cpm", "display"]);
const SOCIAL_MEDIUMS = new Set(["social", "organic_social", "social_organic"]);
const SEARCH_DOMAINS = ["google.", "bing.com", "duckduckgo.com", "yahoo.", "yandex.", "ecosia.org"];
const SOCIAL_DOMAINS = [
  "facebook.com",
  "instagram.com",
  "t.co",
  "x.com",
  "twitter.com",
  "linkedin.com",
  "pinterest.com",
];
const PLATFORM_SOURCES = new Map<string, AdPlatform>([
  ["facebook", "meta"],
  ["fb", "meta"],
  ["instagram", "meta"],
  ["ig", "meta"],
  ["meta", "meta"],
  ["google", "google"],
  ["youtube", "google"],
  ["adwords", "google"],
]);
const CHANNEL_OF: Readonly<Record<Platform, Channel>> = {
  meta: "meta_ads",
  google: "google_ads",
  whatsapp: "whatsapp",
  email: "email",
  social: "social",
};

const ANY_SUFFIX = String.raw`(?:com|[a-z]{2}|(?:co|com)\.[a-z]{2})`;

function onDomain(host: string, domain: string): boolean {
  if (!domain.endsWith(".")) return host === domain || host.endsWith(`.${domain}`);
  const name = domain.slice(0, -1).replaceAll(".", String.raw`\.`);
  return new RegExp(String.raw`(?:^|\.)${name}\.${ANY_SUFFIX}$`).test(host);
}

function anyDomain(host: string, domains: readonly string[]): boolean {
  return domains.some((domain) => onDomain(host, domain));
}

function lower(value: string | null): string {
  return (value ?? "").trim().toLowerCase();
}

export function isCountedOrder(order: Pick<MatchOrder, "financialStatus" | "cancelled">): boolean {
  return !order.cancelled && !EXCLUDED_STATUSES.has(order.financialStatus);
}

export function indexCampaigns(campaigns: readonly MatchCampaign[]): CampaignIndex {
  const byCoupon = new Map<string, MatchCampaign>();
  const byUtm = new Map<string, MatchCampaign>();
  for (const campaign of campaigns) {
    const coupon = (campaign.couponCode ?? "").trim().toUpperCase();
    const utm = lower(campaign.utmCampaign);
    if (coupon !== "" && !byCoupon.has(coupon)) byCoupon.set(coupon, campaign);
    if (utm !== "" && !byUtm.has(utm)) byUtm.set(utm, campaign);
  }
  return { byCoupon, byUtm };
}

export function landingSourceOf(order: MatchOrder): LandingSource {
  const medium = lower(order.utmMedium);
  const host = lower(order.referrerDomain);
  if (medium === "email") return "email";
  if (medium === "whatsapp") return "whatsapp";
  if (SOCIAL_MEDIUMS.has(medium)) return "social";
  if (PAID_MEDIUMS.has(medium)) return "direct";
  if (isAiAssistantDomain(lower(order.utmSource)) || (host !== "" && isAiAssistantDomain(host))) return "ai_assistant";
  if (host === "") return "direct";
  if (anyDomain(host, SEARCH_DOMAINS)) return "organic";
  if (anyDomain(host, SOCIAL_DOMAINS)) return "social";
  return "referral";
}

export function paidPlatformOf(order: MatchOrder): AdPlatform | null {
  if (!PAID_MEDIUMS.has(lower(order.utmMedium))) return null;
  const bySource = PLATFORM_SOURCES.get(lower(order.utmSource));
  if (bySource !== undefined) return bySource;
  const host = lower(order.referrerDomain);
  if (anyDomain(host, ["facebook.com", "instagram.com"])) return "meta";
  if (anyDomain(host, ["google.", "youtube.com"])) return "google";
  return null;
}

function matched(campaign: MatchCampaign, method: MatchMethod, order: MatchOrder): MatchOutcome {
  return {
    kind: "attributed",
    attribution: {
      method,
      platform: campaign.platform,
      channel: CHANNEL_OF[campaign.platform],
      campaignId: campaign.campaignId,
      landingSource: landingSourceOf(order),
    },
  };
}

export function matchOrder(order: MatchOrder, index: CampaignIndex): MatchOutcome {
  if (!isCountedOrder(order)) return { kind: "excluded" };
  const byCoupon = order.discountCodes
    .map((code) => index.byCoupon.get(code.trim().toUpperCase()))
    .find((campaign) => campaign !== undefined);
  if (byCoupon !== undefined) return matched(byCoupon, "coupon", order);
  const byUtm = index.byUtm.get(lower(order.utmCampaign));
  if (byUtm !== undefined) return matched(byUtm, "utm", order);
  return {
    kind: "attributed",
    attribution: {
      method: "none",
      platform: paidPlatformOf(order),
      channel: null,
      campaignId: null,
      landingSource: landingSourceOf(order),
    },
  };
}

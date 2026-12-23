import { isAiAssistantDomain } from "./ai-domains.ts";
import type { AdPlatform, Channel, LandingSource, Platform } from "./domain.ts";

export type LandingVisit = {
  readonly utmSource: string | null;
  readonly utmMedium: string | null;
  readonly referrerDomain: string | null;
};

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
export const CHANNEL_OF_PLATFORM: Readonly<Record<Platform, Channel>> = {
  meta: "meta_ads",
  google: "google_ads",
  whatsapp: "whatsapp",
  email: "email",
  social: "social",
};

const ANY_SUFFIX = String.raw`(?:com|[a-z]{2}|(?:co|com)\.[a-z]{2})`;

export function isPaidMedium(medium: string | null): boolean {
  return PAID_MEDIUMS.has(utmKey(medium));
}

function onDomain(host: string, domain: string): boolean {
  if (!domain.endsWith(".")) return host === domain || host.endsWith(`.${domain}`);
  const name = domain.slice(0, -1).replaceAll(".", String.raw`\.`);
  return new RegExp(String.raw`(?:^|\.)${name}\.${ANY_SUFFIX}$`).test(host);
}

function anyDomain(host: string, domains: readonly string[]): boolean {
  return domains.some((domain) => onDomain(host, domain));
}

export function utmKey(value: string | null): string {
  return (value ?? "").trim().toLowerCase();
}

export function landingSourceOf(visit: LandingVisit): LandingSource {
  const medium = utmKey(visit.utmMedium);
  const host = utmKey(visit.referrerDomain);
  if (medium === "email") return "email";
  if (medium === "whatsapp") return "whatsapp";
  if (SOCIAL_MEDIUMS.has(medium)) return "social";
  if (isPaidMedium(medium)) return "direct";
  if (isAiAssistantDomain(utmKey(visit.utmSource)) || (host !== "" && isAiAssistantDomain(host))) return "ai_assistant";
  if (host === "") return "direct";
  if (anyDomain(host, SEARCH_DOMAINS)) return "organic";
  if (anyDomain(host, SOCIAL_DOMAINS)) return "social";
  return "referral";
}

export function paidPlatformOf(visit: LandingVisit): AdPlatform | null {
  if (!isPaidMedium(visit.utmMedium)) return null;
  const bySource = PLATFORM_SOURCES.get(utmKey(visit.utmSource));
  if (bySource !== undefined) return bySource;
  const host = utmKey(visit.referrerDomain);
  if (anyDomain(host, ["facebook.com", "instagram.com"])) return "meta";
  if (anyDomain(host, ["google.", "youtube.com"])) return "google";
  return null;
}

export function hostOf(referrer: string | null): string | null {
  if (referrer === null || referrer.trim() === "") return null;
  try {
    return new URL(referrer.includes("://") ? referrer : `https://${referrer}`).hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
}

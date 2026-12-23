import { z } from "zod";
import { LIMITS } from "./limits.ts";

export const COMPETITOR_SOURCES = ["citeladder", "manual"] as const;
export const COMPETITOR_AD_SOURCES = ["manual", "meta_api", "provider"] as const;
export const COMPETITOR_AD_STATUSES = ["running", "stopped", "unknown"] as const;
export const COMPETITOR_AD_PLATFORMS = [
  "facebook",
  "instagram",
  "audience_network",
  "messenger",
  "whatsapp",
  "threads",
  "google",
  "youtube",
  "other",
] as const;
export const COMPETITOR_AD_FORMATS = ["image", "video", "carousel", "text"] as const;
export const COMPETITOR_AD_ANGLES = [
  "price",
  "quality",
  "gifting",
  "festival",
  "social_proof",
  "problem_solution",
] as const;

export type CompetitorSource = (typeof COMPETITOR_SOURCES)[number];
export type CompetitorAdSourceKind = (typeof COMPETITOR_AD_SOURCES)[number];
export type CompetitorAdStatus = (typeof COMPETITOR_AD_STATUSES)[number];
export type CompetitorAdPlatform = (typeof COMPETITOR_AD_PLATFORMS)[number];
export type CompetitorAdFormat = (typeof COMPETITOR_AD_FORMATS)[number];
export type CompetitorAdAngle = (typeof COMPETITOR_AD_ANGLES)[number];

export const FB_PAGE_ID_PATTERN = /^\d{1,30}$/;
export const IG_HANDLE_PATTERN = /^[a-z0-9._]{1,30}$/;

const tagText = z.string().trim().min(1).max(LIMITS.competitorAdTagChars).nullable();

export const competitorAdTagsSchema = z
  .object({
    angles: z.array(z.enum(COMPETITOR_AD_ANGLES)).max(COMPETITOR_AD_ANGLES.length),
    offer: tagText,
    product_category: tagText,
    hook: tagText,
  })
  .strict();

export type CompetitorAdTags = z.infer<typeof competitorAdTagsSchema>;

export const UNTAGGED: CompetitorAdTags = { angles: [], offer: null, product_category: null, hook: null };

export const ASSET_TYPES = [
  { contentType: "image/png", extension: "png" },
  { contentType: "image/jpeg", extension: "jpg" },
  { contentType: "image/webp", extension: "webp" },
  { contentType: "image/gif", extension: "gif" },
  { contentType: "video/mp4", extension: "mp4" },
  { contentType: "video/webm", extension: "webm" },
] as const;

export type AssetContentType = (typeof ASSET_TYPES)[number]["contentType"];

export const ASSET_KEY_PATTERN = /^[a-z0-9_-]+(?:\/[a-z0-9_-]+)*\.(?:png|jpg|webp|gif|mp4|webm)$/;

export function assetExtension(contentType: string): string | null {
  return ASSET_TYPES.find((type) => type.contentType === contentType)?.extension ?? null;
}

export function assetContentType(key: string): AssetContentType | null {
  if (!ASSET_KEY_PATTERN.test(key)) return null;
  const extension = key.slice(key.lastIndexOf(".") + 1);
  return ASSET_TYPES.find((type) => type.extension === extension)?.contentType ?? null;
}

const utf8 = new TextEncoder();

function withinBytes(limit: number) {
  return (text: string) => utf8.encode(text).byteLength <= limit;
}

const httpUrl = z.url({ protocol: /^https?$/ }).refine(withinBytes(LIMITS.externalTextBytes), "too long");

export const manualCaptureSchema = z.object({
  competitorId: z.uuid(),
  adUrl: httpUrl,
  platform: z.enum(COMPETITOR_AD_PLATFORMS),
  format: z.enum(COMPETITOR_AD_FORMATS).nullable(),
  startDate: z.iso.date(),
  copyText: z.string().trim().min(1).refine(withinBytes(LIMITS.competitorAdCopyBytes), "too long").nullable(),
  landingUrl: httpUrl.nullable(),
});

export type ManualCapture = z.infer<typeof manualCaptureSchema>;

export type PulledCompetitorAd = {
  readonly externalRef: string;
  readonly platform: CompetitorAdPlatform;
  readonly format: CompetitorAdFormat | null;
  readonly startDate: string | null;
  readonly lastSeenActive: string | null;
  readonly status: Exclude<CompetitorAdStatus, "unknown">;
  readonly copyText: string | null;
  readonly landingUrl: string | null;
  readonly imageUrl: string | null;
};

const FACEBOOK_HOST = /(?:^|\.)(?:facebook|fb)\.com$/;
const INSTAGRAM_HOST = /(?:^|\.)instagram\.com$/;

function urlFrom(text: string): URL | null {
  const full = /^https?:\/\//i.test(text) ? text : `https://${text}`;
  return URL.canParse(full) ? new URL(full) : null;
}

export function facebookPageIdFrom(text: string): string | null {
  if (FB_PAGE_ID_PATTERN.test(text)) return text;
  const url = urlFrom(text);
  if (url === null || !FACEBOOK_HOST.test(url.hostname)) return null;
  const id =
    url.searchParams.get("view_all_page_id") ?? (url.pathname === "/profile.php" ? url.searchParams.get("id") : null);
  return id !== null && FB_PAGE_ID_PATTERN.test(id) ? id : null;
}

export function adLibraryIdFrom(adUrl: string): string | null {
  const url = urlFrom(adUrl);
  if (url === null || !FACEBOOK_HOST.test(url.hostname) || !url.pathname.startsWith("/ads/library")) return null;
  const id = url.searchParams.get("id");
  return id !== null && FB_PAGE_ID_PATTERN.test(id) ? id : null;
}

export function instagramHandleFrom(text: string): string | null {
  const url = text.includes("/") ? urlFrom(text) : null;
  if (text.includes("/") && (url === null || !INSTAGRAM_HOST.test(url.hostname))) return null;
  const path = url === null ? [text] : url.pathname.split("/").filter((part) => part !== "");
  if (path.length !== 1) return null;
  const handle = (path[0] ?? "").replace(/^@/, "").toLowerCase();
  return IG_HANDLE_PATTERN.test(handle) ? handle : null;
}

function websiteFrom(text: string): string | null {
  const parsed = httpUrl.safeParse(urlFrom(text)?.origin);
  return parsed.success && new URL(parsed.data).hostname.includes(".") ? parsed.data : null;
}

function optionalText(read: (text: string) => string | null) {
  return z
    .string()
    .trim()
    .transform((text, context) => {
      if (text === "") return null;
      const value = read(text);
      if (value === null) context.addIssue({ code: "custom", message: "not recognised" });
      return value;
    });
}

export const competitorProfileSchema = z
  .object({
    name: z.string().trim().min(1).max(LIMITS.competitorNameChars),
    facebookPage: optionalText(facebookPageIdFrom),
    instagram: optionalText(instagramHandleFrom),
    website: optionalText(websiteFrom),
  })
  .strict()
  .transform((input) => ({
    name: input.name,
    fbPageId: input.facebookPage,
    igHandle: input.instagram,
    website: input.website,
  }));

export type CompetitorProfile = z.output<typeof competitorProfileSchema>;

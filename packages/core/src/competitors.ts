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
  readonly startDate: string | null;
  readonly lastSeenActive: string | null;
  readonly status: Exclude<CompetitorAdStatus, "unknown">;
  readonly copyText: string | null;
};

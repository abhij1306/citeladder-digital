import {
  AD_PLACEMENTS,
  adCopyResultSchema,
  adGenerateResultSchema,
  assetExtension,
  COPY_FIELD_CHARS,
  formatInr,
  generateAllowance,
  LIMITS,
  PLACEMENT_NAMES,
  preScoreBasis,
  rsaCsv,
  withUtm,
  type RsaExport,
  type AdAssetKind,
  type AssetContentType,
  type GenerationUsage,
  type MediaGeneratorConfig,
} from "@citeladder/core";
import type { AdDraftDetail, AdDraftSummary, DraftCampaign } from "@citeladder/db";
import { z } from "zod";
import { formatCount } from "./insights";

export const newDraftSchema = z
  .object({
    brief: z.string().trim().min(1).max(LIMITS.adBriefChars),
    product_id: z.string().trim().min(1).max(LIMITS.actionRefChars).nullable(),
    campaign_ref: z.string().regex(/^meta:\d{1,30}$/),
    ad_set_id: z
      .string()
      .trim()
      .regex(/^\d{1,30}$/),
    placement: z.enum(AD_PLACEMENTS),
    brief_action_id: z.uuid().nullable(),
  })
  .strict();
export type NewDraftBody = z.infer<typeof newDraftSchema>;

export const addItemSchema = z
  .object({
    asset_id: z.uuid(),
    primary_text: z.string().trim().min(1).max(COPY_FIELD_CHARS.primary_text),
    headline: z.string().trim().min(1).max(COPY_FIELD_CHARS.headline),
    description: z.string().trim().min(1).max(COPY_FIELD_CHARS.description),
    url: z.url({ protocol: /^https?$/ }).max(LIMITS.externalTextBytes - LIMITS.adUtmReserveBytes),
  })
  .strict();

export const base64Bytes = (data: string) => (data.length / 4) * 3 - (data.length - data.replace(/=+$/, "").length);

export function formText(form: FormData, name: string): string {
  const value = form.get(name);
  return typeof value === "string" ? value : "";
}

function base64File(maxBytes: number) {
  return z
    .string()
    .min(4)
    .regex(/^[A-Za-z0-9+/]+={0,2}$/)
    .refine((data) => data.length % 4 === 0)
    .refine((data) => base64Bytes(data) > 0 && base64Bytes(data) <= maxBytes);
}

export const coverSchema = z
  .object({ content_type: z.enum(["image/jpeg", "image/png"]), data: base64File(LIMITS.adCoverBytes) })
  .strict();

export const uploadSchema = z
  .object({
    content_type: z.string().refine((value): value is AssetContentType => assetExtension(value) !== null),
    data: base64File(LIMITS.adAssetBytes),
    file_name: z.string().trim().min(1).max(LIMITS.adFileNameChars),
    cover: coverSchema.nullable(),
  })
  .strict()
  .refine((upload) => upload.cover === null || upload.content_type.startsWith("video/"), { path: ["cover"] });

export const generateSchema = z
  .object({
    note: z
      .string()
      .trim()
      .max(LIMITS.adPromptNoteChars)
      .transform((note) => (note === "" ? null : note)),
    start_asset_id: z.uuid().nullable(),
  })
  .strict();

export const assetDecisionSchema = z.object({ decision: z.enum(["accept", "discard"]) }).strict();

export const draftCreatedSchema = z.object({ id: z.uuid() });
export const copyOutcomeSchema = z.object({
  outcome: z.union([adCopyResultSchema, z.object({ kind: z.literal("pending") })]),
});
export const generateOutcomeSchema = z.object({
  outcome: z.union([adGenerateResultSchema, z.object({ kind: z.literal("pending") })]),
});
export const itemOutcomeSchema = z.object({ outcome: z.enum(["added", "asset_not_ready", "full", "not_found"]) });

export function assetKind(contentType: AssetContentType): AdAssetKind {
  return contentType.startsWith("video/") ? "video" : "image";
}

export type GeneratorView =
  | { readonly kind: "off" }
  | {
      readonly kind: "on";
      readonly usage: string;
      readonly disabled: string | null;
      readonly video: string | null;
    };

export function generatorView(config: MediaGeneratorConfig, usage: GenerationUsage): GeneratorView {
  if (config.kind === "none") return { kind: "off" };
  const allowance = generateAllowance(config, usage);
  const counts = `${formatCount(usage.count)} of ${formatCount(config.monthly_count_cap)} generations this month`;
  const money = `${formatInr(usage.paise)} of ${formatInr(config.monthly_paise_cap)}`;
  return {
    kind: "on",
    usage: `${counts} · ${money}`,
    disabled: allowance.kind === "capped" ? allowance.reason : null,
    video:
      config.kind === "runway"
        ? `Makes one vertical ${config.seconds}-second video for ${formatInr(config.cost_per_generation_paise)}.`
        : null,
  };
}

export type ItemView = {
  readonly id: string;
  readonly campaign: string;
  readonly adSet: string;
  readonly assetId: string;
  readonly primaryText: string;
  readonly headline: string;
  readonly description: string;
  readonly url: string;
  readonly score: string;
  readonly basis: string;
  readonly critique: string | null;
  readonly state: "draft" | "paused" | "active";
  readonly metaAdId: string | null;
};

export function itemViews(
  draft: Pick<AdDraftDetail, "items">,
  campaigns: readonly Pick<DraftCampaign, "ref" | "name">[],
): readonly ItemView[] {
  return draft.items.map((item) => ({
    id: item.id,
    campaign: campaigns.find((campaign) => campaign.ref === item.campaignRef)?.name ?? item.campaignRef,
    adSet: item.adSetName ?? item.adSetRef.replace(/^meta:/, "Ad set "),
    assetId: item.assetId,
    primaryText: item.primaryText,
    headline: item.headline,
    description: item.description,
    url: item.url,
    score: item.score.kind === "scored" ? String(item.score.score) : "Not enough history",
    basis: preScoreBasis(item.score),
    critique: item.critique,
    state: item.platformAdId === null ? "draft" : item.adStatus,
    metaAdId: item.platformAdId,
  }));
}

export function draftMeta(draft: Pick<AdDraftDetail, "placement" | "adSetRef">): string {
  return `${PLACEMENT_NAMES[draft.placement]} · Ad set ${draft.adSetRef.replace(/^meta:/, "")} · Ads start paused`;
}

export function draftTitle(draft: Pick<AdDraftSummary, "brief">): string {
  const text = draft.brief.text.split("\n")[0] ?? "";
  return text.length <= LIMITS.segmentNameChars ? text : `${text.slice(0, LIMITS.segmentNameChars - 1).trimEnd()}…`;
}

export const DRAFT_STATUS_WORDS = {
  draft: "Draft",
  in_review: "In review",
  launched: "Launched",
  declined: "Declined",
} as const;

export function critiqueOf(notes: readonly (string | null)[]): string | null {
  const kept = [...new Set(notes.filter((note): note is string => note !== null))];
  return kept.length === 0 ? null : kept.join(" ");
}

export function rsaExport(
  draft: Pick<AdDraftDetail, "copy"> & { readonly items: readonly { readonly url: string }[] },
): RsaExport | null {
  const first = draft.items[0];
  if (draft.copy === null || first === undefined) return null;
  const metaUtm = new URLSearchParams(first.url.includes("?") ? first.url.slice(first.url.indexOf("?")) : "");
  const google = new URLSearchParams({
    utm_source: "google",
    utm_medium: "cpc",
    utm_campaign: metaUtm.get("utm_campaign") ?? "",
  });
  return rsaCsv({
    headlines: [...draft.copy.headline, ...draft.copy.primary_text].map((variant) => variant.text),
    descriptions: [...draft.copy.description, ...draft.copy.primary_text].map((variant) => variant.text),
    finalUrl: withUtm(first.url, google.toString()),
  });
}

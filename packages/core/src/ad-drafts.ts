import { z } from "zod";
import { csvText } from "./csv.ts";
import { clientSlugSchema } from "./domain.ts";
import { LIMITS } from "./limits.ts";
import { RUNWAY_ENDPOINT, RUNWAY_MODEL_NAMES, RUNWAY_SECONDS, runwaySecondsText } from "./runway.ts";

export const AD_DRAFT_STATUSES = ["draft", "in_review", "launched", "declined"] as const;
export const AD_ASSET_KINDS = ["image", "video"] as const;
export const AD_ASSET_ORIGINS = ["upload", "generated"] as const;
export const MEDIA_GENERATOR_KINDS = ["none", "mcp", "api", "runway"] as const;
export const AD_PLACEMENTS = ["automatic", "feeds", "stories_reels"] as const;
export const AD_COPY_STATES = ["none", "writing", "ready", "failed"] as const;
export const AD_ITEM_STATUSES = ["paused", "active"] as const;
export const COPY_FIELDS = ["primary_text", "headline", "description"] as const;

export type AdDraftStatus = (typeof AD_DRAFT_STATUSES)[number];
export type AdAssetKind = (typeof AD_ASSET_KINDS)[number];
export type AdAssetOrigin = (typeof AD_ASSET_ORIGINS)[number];
export type MediaGeneratorKind = (typeof MEDIA_GENERATOR_KINDS)[number];
export type AdPlacement = (typeof AD_PLACEMENTS)[number];
export type AdCopyState = (typeof AD_COPY_STATES)[number];
export type CopyField = (typeof COPY_FIELDS)[number];

export const PLACEMENT_NAMES: Readonly<Record<AdPlacement, string>> = {
  automatic: "Automatic placements",
  feeds: "Feeds",
  stories_reels: "Stories and Reels",
};

export const COPY_FIELD_NAMES: Readonly<Record<CopyField, string>> = {
  primary_text: "Primary text",
  headline: "Headline",
  description: "Description",
};

export const COPY_FIELD_CHARS: Readonly<Record<CopyField, number>> = {
  primary_text: LIMITS.adPrimaryTextChars,
  headline: LIMITS.adHeadlineChars,
  description: LIMITS.adDescriptionChars,
};

export const META_REF_PATTERN = /^meta:\d{1,30}$/;
export const metaRefSchema = z.string().regex(META_REF_PATTERN);

export const adBriefSchema = z
  .object({
    text: z.string().trim().min(1).max(LIMITS.adBriefChars),
    product_id: z.string().trim().min(1).max(LIMITS.actionRefChars).nullable(),
  })
  .strict();
export type AdBrief = z.infer<typeof adBriefSchema>;

function variantSchema(field: CopyField) {
  return z
    .object({
      text: z.string().trim().min(1).max(COPY_FIELD_CHARS[field]),
      note: z.string().trim().min(1).max(LIMITS.adCopyNoteChars).nullable(),
    })
    .strict();
}

function variantList(field: CopyField) {
  return z.array(variantSchema(field)).min(LIMITS.adCopyVariantsMin).max(LIMITS.adCopyVariantsMax);
}

export const copyVariantsSchema = z
  .object({
    primary_text: variantList("primary_text"),
    headline: variantList("headline"),
    description: variantList("description"),
  })
  .strict();
export type CopyVariants = z.infer<typeof copyVariantsSchema>;
export type CopyVariant = CopyVariants[CopyField][number];

const caps = {
  monthly_count_cap: z.number().int().min(0),
  monthly_paise_cap: z.number().int().min(0),
  cost_per_generation_paise: z.number().int().min(0),
};
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
const endpoint = z.url({ protocol: /^https?$/ }).refine((url) => {
  const parsed = new URL(url);
  return parsed.protocol === "https:" || LOOPBACK_HOSTS.has(parsed.hostname);
}, "the generator endpoint must use https");
const secretRef = z.string().regex(/^MEDIA_GENERATOR_(?:[A-Z0-9]+_)*(?:TOKEN|API_KEY)$/);
const model = z.string().trim().min(1).max(LIMITS.actionRefChars);

function secondsText(input: unknown): string {
  const parsed = z.object({ model: z.enum(RUNWAY_MODEL_NAMES) }).safeParse(input);
  return parsed.success ? runwaySecondsText(parsed.data.model) : "another number of";
}

export const mediaGeneratorSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("none") }).strict(),
  z
    .object({
      kind: z.literal("mcp"),
      endpoint,
      tool: z.string().regex(/^[A-Za-z0-9_.-]{1,64}$/),
      model,
      secret_ref: secretRef,
      ...caps,
    })
    .strict(),
  z.object({ kind: z.literal("api"), endpoint, model, secret_ref: secretRef, ...caps }).strict(),
  z
    .object({
      kind: z.literal("runway"),
      endpoint: endpoint.default(RUNWAY_ENDPOINT),
      model: z.enum(RUNWAY_MODEL_NAMES),
      seconds: z.number().int(),
      secret_ref: secretRef,
      ...caps,
    })
    .strict()
    .refine((config) => RUNWAY_SECONDS[config.model].includes(config.seconds), {
      path: ["seconds"],
      error: ({ input }) => `this model makes videos of ${secondsText(input)} seconds`,
    }),
]);
export type MediaGeneratorConfig = z.infer<typeof mediaGeneratorSchema>;
export type ConnectedGenerator = Exclude<MediaGeneratorConfig, { kind: "none" }>;

export type GenerationUsage = { readonly count: number; readonly paise: number };

export type GenerateAllowance =
  | { readonly kind: "off" }
  | { readonly kind: "allowed"; readonly candidates: number }
  | { readonly kind: "capped"; readonly reason: string };

export function generateAllowance(config: MediaGeneratorConfig, usage: GenerationUsage): GenerateAllowance {
  if (config.kind === "none") return { kind: "off" };
  if (config.monthly_count_cap === 0 || config.monthly_paise_cap === 0) {
    return { kind: "capped", reason: "Generation is off for this client: the monthly cap is 0." };
  }
  const byCount = config.monthly_count_cap - usage.count;
  const byMoney =
    config.cost_per_generation_paise === 0
      ? LIMITS.adGeneratorCandidates
      : Math.floor((config.monthly_paise_cap - usage.paise) / config.cost_per_generation_paise);
  const perRun = config.kind === "runway" ? 1 : LIMITS.adGeneratorCandidates;
  const candidates = Math.min(perRun, byCount, byMoney);
  if (candidates > 0) return { kind: "allowed", candidates };
  return {
    kind: "capped",
    reason:
      byCount <= 0
        ? "This client reached its monthly generation cap."
        : "This client reached its monthly generation spend cap.",
  };
}

const LIKENESS = ["celebrity", "famous person", "lookalike", "look-alike", "likeness", "face of", "portrait of"];
const COPYRIGHTED = [
  "disney",
  "marvel",
  "pixar",
  "mickey mouse",
  "spider-man",
  "spiderman",
  "batman",
  "superman",
  "pokemon",
  "pikachu",
  "harry potter",
  "star wars",
  "hello kitty",
  "doraemon",
  "chhota bheem",
];
const BRANDING = ["logo", "trademark", "brand mark"];

export type PromptCheck = { readonly kind: "ok" } | { readonly kind: "refused"; readonly reason: string };

function mentions(text: string, term: string): boolean {
  const escaped = term.toLowerCase().replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(String.raw`(^|[^a-z0-9])${escaped}($|[^a-z0-9])`).test(text);
}

export function checkPrompt(prompt: string, competitors: readonly string[]): PromptCheck {
  const text = prompt.toLowerCase();
  const competitor = competitors.find((name) => name.trim() !== "" && mentions(text, name.trim()));
  if (competitor !== undefined) return { kind: "refused", reason: `The prompt names a competitor (${competitor}).` };
  if (LIKENESS.some((term) => mentions(text, term))) {
    return { kind: "refused", reason: "The prompt asks for a real person's face or likeness." };
  }
  if (COPYRIGHTED.some((term) => mentions(text, term))) {
    return { kind: "refused", reason: "The prompt names a copyrighted character or studio." };
  }
  if (BRANDING.some((term) => mentions(text, term))) {
    return { kind: "refused", reason: "The prompt asks for a logo or brand mark." };
  }
  return { kind: "ok" };
}

export function namesCompetitor(text: string, competitors: readonly string[]): boolean {
  const lower = text.toLowerCase();
  return competitors.some((name) => name.trim() !== "" && mentions(lower, name.trim()));
}

export function copyNote(field: CopyField, text: string): string | null {
  switch (field) {
    case "primary_text": {
      const first = text.split("\n")[0] ?? "";
      return first.length > LIMITS.adHookChars
        ? `First line is over ${LIMITS.adHookChars} characters; feeds cut it.`
        : null;
    }
    case "headline":
      return text.length > LIMITS.adHeadlineVisibleChars
        ? `Headline is over ${LIMITS.adHeadlineVisibleChars} characters; feeds cut it.`
        : null;
    case "description":
      return null;
    default: {
      const unreachable: never = field;
      return unreachable;
    }
  }
}

export function adUtm(input: { readonly utmCampaign: string; readonly content: string }): string {
  const params = new URLSearchParams({
    utm_source: "facebook",
    utm_medium: "paid_social",
    utm_campaign: input.utmCampaign,
    utm_content: input.content,
  });
  return params.toString();
}

export function withUtm(url: string, utm: string): string {
  const target = new URL(url);
  const kept = new URLSearchParams();
  for (const [key, value] of target.searchParams) {
    if (!key.startsWith("utm_")) kept.append(key, value);
  }
  for (const [key, value] of new URLSearchParams(utm)) kept.set(key, value);
  target.search = kept.toString();
  return target.toString();
}

export type PastAd = { readonly campaign: string; readonly matchedReturn: number };

export type PreScore =
  | { readonly kind: "not_enough_history"; readonly ads: number }
  | { readonly kind: "scored"; readonly score: number; readonly ads: number; readonly months: number };

export const preScoreSchema: z.ZodType<PreScore> = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("not_enough_history"), ads: z.number().int().min(0) }),
  z.object({
    kind: z.literal("scored"),
    score: z.number().int().min(0).max(100),
    ads: z.number().int().min(0),
    months: z.number().int().positive(),
  }),
]);

const CAMPAIGN_WEIGHT = 70;
const COPY_WEIGHT = 15;
const NEUTRAL_SHARE = 0.5;

function campaignShare(history: readonly PastAd[], campaign: string): number {
  const own = history.filter((ad) => ad.campaign === campaign);
  if (own.length === 0) return NEUTRAL_SHARE;
  const mean = own.reduce((sum, ad) => sum + ad.matchedReturn, 0) / own.length;
  return history.filter((ad) => ad.matchedReturn <= mean).length / history.length;
}

export function preScore(input: {
  readonly history: readonly PastAd[];
  readonly campaign: string;
  readonly copy: { readonly primaryText: string; readonly headline: string };
}): PreScore {
  const ads = input.history.length;
  if (ads < LIMITS.adScoreMinHistory) return { kind: "not_enough_history", ads };
  const hook = copyNote("primary_text", input.copy.primaryText) === null ? COPY_WEIGHT : 0;
  const headline = copyNote("headline", input.copy.headline) === null ? COPY_WEIGHT : 0;
  const score = Math.round(campaignShare(input.history, input.campaign) * CAMPAIGN_WEIGHT + hook + headline);
  return { kind: "scored", score: Math.min(100, Math.max(0, score)), ads, months: LIMITS.adScoreHistoryMonths };
}

export function preScoreBasis(score: PreScore): string {
  switch (score.kind) {
    case "not_enough_history":
      return `Not enough history: ${score.ads} past ads with matched orders, ${LIMITS.adScoreMinHistory} needed`;
    case "scored":
      return `Based on ${score.ads} past ads, last ${score.months} months`;
    default: {
      const unreachable: never = score;
      return unreachable;
    }
  }
}

export type RsaExport =
  { readonly kind: "ok"; readonly csv: string } | { readonly kind: "short"; readonly reason: string };

export function rsaCsv(input: {
  readonly headlines: readonly string[];
  readonly descriptions: readonly string[];
  readonly finalUrl: string;
}): RsaExport {
  const unique = (items: readonly string[], max: number, chars: number) =>
    [...new Set(items.map((item) => item.trim()))].filter((item) => item !== "" && item.length <= chars).slice(0, max);
  const headlines = unique(input.headlines, LIMITS.rsaHeadlinesMax, LIMITS.rsaHeadlineChars);
  const descriptions = unique(input.descriptions, LIMITS.rsaDescriptionsMax, LIMITS.rsaDescriptionChars);
  if (headlines.length < LIMITS.rsaHeadlinesMin || descriptions.length < LIMITS.rsaDescriptionsMin) {
    return {
      kind: "short",
      reason: `Google needs at least ${LIMITS.rsaHeadlinesMin} headlines of up to ${LIMITS.rsaHeadlineChars} characters and ${LIMITS.rsaDescriptionsMin} descriptions of up to ${LIMITS.rsaDescriptionChars}; this draft has ${headlines.length} and ${descriptions.length}.`,
    };
  }
  const head = [
    "Campaign",
    "Ad group",
    ...Array.from({ length: LIMITS.rsaHeadlinesMax }, (_, index) => `Headline ${index + 1}`),
    ...Array.from({ length: LIMITS.rsaDescriptionsMax }, (_, index) => `Description ${index + 1}`),
    "Final URL",
    "Ad type",
  ];
  const pad = (items: readonly string[], length: number) => Array.from({ length }, (_, index) => items[index] ?? "");
  const row = [
    "",
    "",
    ...pad(headlines, LIMITS.rsaHeadlinesMax),
    ...pad(descriptions, LIMITS.rsaDescriptionsMax),
    input.finalUrl,
    "Responsive search ad",
  ];
  return { kind: "ok", csv: csvText([head, row]) };
}

export const AD_QUEUE = "ads";
export const AD_VISUAL_QUEUE = "ad_visuals";
export const AD_COPY_JOB = "ad_copy";
export const AD_GENERATE_JOB = "ad_generate";
export const AD_SETS_JOB = "ad_sets_check";

export const adCopyPayloadSchema = z.object({ clientId: clientSlugSchema, draftId: z.uuid() }).strict();
export const adGeneratePayloadSchema = z
  .object({
    clientId: clientSlugSchema,
    draftId: z.uuid(),
    userId: z.uuid(),
    requestId: z.uuid().optional(),
    note: z.string().trim().min(1).max(LIMITS.adPromptNoteChars).nullable(),
    startAssetId: z.uuid().nullable().default(null),
  })
  .strict();
export type AdCopyPayload = z.infer<typeof adCopyPayloadSchema>;
export type AdGeneratePayload = z.infer<typeof adGeneratePayloadSchema>;

export const adCopyResultSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("written") }),
  z.object({ kind: z.literal("failed"), reason: z.string() }),
]);
export const adGenerateResultSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("generated"), assets: z.number().int().min(1) }),
  z.object({ kind: z.literal("off") }),
  z.object({ kind: z.literal("capped"), reason: z.string() }),
  z.object({ kind: z.literal("refused"), reason: z.string() }),
  z.object({ kind: z.literal("failed"), reason: z.string() }),
]);
export type AdCopyResult = z.infer<typeof adCopyResultSchema>;
export type AdGenerateResult = z.infer<typeof adGenerateResultSchema>;

const adSetAskSchema = z
  .object({ campaign: metaRefSchema, ad_set: metaRefSchema, ads: z.number().int().positive() })
  .strict();
export const adSetsPayloadSchema = z
  .object({ clientId: clientSlugSchema, ad_sets: z.array(adSetAskSchema).min(1).max(LIMITS.adDraftItems) })
  .strict();
export type AdSetsPayload = z.infer<typeof adSetsPayloadSchema>;

export const adSetsResultSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("checked"),
    ad_sets: z.array(z.object({ ad_set: metaRefSchema, name: z.string().nullable(), problem: z.string().nullable() })),
  }),
  z.object({ kind: z.literal("unavailable"), reason: z.string() }),
]);
export type AdSetsResult = z.infer<typeof adSetsResultSchema>;

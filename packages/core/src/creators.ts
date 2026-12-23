import { z } from "zod";
import { LIMITS } from "./limits.ts";
import { addDays, localDateSchema } from "./time.ts";

export const CREATOR_PLATFORMS = ["instagram", "youtube", "facebook", "x", "linkedin", "other"] as const;
export const CREATOR_CAMPAIGN_KINDS = ["influencer", "ugc"] as const;
export const CREATOR_PAYMENTS = ["agreed", "invoiced", "paid"] as const;
export const DELIVERABLE_KINDS = ["reel", "story", "post", "long_video", "short_video", "photo"] as const;
export const DELIVERABLE_STATUSES = ["due", "submitted", "changes_requested", "approved", "posted"] as const;
export const USAGE_RIGHTS = ["none", "organic", "paid_ads"] as const;

export type CreatorPlatform = (typeof CREATOR_PLATFORMS)[number];
export type CreatorCampaignKind = (typeof CREATOR_CAMPAIGN_KINDS)[number];
export type CreatorPayment = (typeof CREATOR_PAYMENTS)[number];
export type DeliverableKind = (typeof DELIVERABLE_KINDS)[number];
export type DeliverableStatus = (typeof DELIVERABLE_STATUSES)[number];

export const CREATOR_PLATFORM_NAMES: Readonly<Record<CreatorPlatform, string>> = {
  instagram: "Instagram",
  youtube: "YouTube",
  facebook: "Facebook",
  x: "X",
  linkedin: "LinkedIn",
  other: "Other",
};

export const DELIVERABLE_NAMES: Readonly<Record<DeliverableKind, string>> = {
  reel: "Reel",
  story: "Story",
  post: "Post",
  long_video: "Long video",
  short_video: "Short video",
  photo: "Photo",
};

export const CREATOR_HANDLE_PATTERN = new RegExp(`^[A-Za-z0-9._-]{1,${LIMITS.creatorHandleChars}}$`);
export const CREATOR_CODE_PATTERN = new RegExp(
  `^[A-Z0-9][A-Z0-9_-]{${LIMITS.creatorCodeCharsMin - 1},${LIMITS.creatorCodeCharsMax - 1}}$`,
);

export function normalCode(code: string): string {
  return code.trim().toUpperCase();
}

const utf8 = new TextEncoder();
const withinBytes = (limit: number) => (text: string) => utf8.encode(text).byteLength <= limit;
const webAddress = z.url({ protocol: /^https?$/ }).refine(withinBytes(LIMITS.externalTextBytes), "too long");
const paise = z.number().int().min(0).max(LIMITS.creatorFeePaiseMax);
const productId = z.string().trim().min(1).refine(withinBytes(LIMITS.externalIdBytes), "too long").nullable();

export const creatorContactSchema = z
  .object({
    email: z.email().max(LIMITS.emailBytes).nullable(),
    phone: z
      .string()
      .trim()
      .min(LIMITS.creatorPhoneCharsMin)
      .max(LIMITS.creatorPhoneCharsMax)
      .regex(/^\+?\d[\d -]*\d$/)
      .nullable(),
  })
  .strict()
  .refine((contact) => contact.email !== null || contact.phone !== null, "enter an email or a phone number");
export type CreatorContact = z.infer<typeof creatorContactSchema>;

export const newCreatorSchema = z
  .object({
    name: z.string().trim().min(1).max(LIMITS.clientNameChars),
    platform: z.enum(CREATOR_PLATFORMS),
    handle: z
      .string()
      .trim()
      .transform((handle) => handle.replace(/^@/, ""))
      .pipe(z.string().regex(CREATOR_HANDLE_PATTERN)),
    followers: z.number().int().min(0).max(LIMITS.creatorFollowersMax).nullable(),
    niche: z.string().trim().min(1).max(LIMITS.creatorNicheChars).nullable(),
  })
  .strict();
export type NewCreator = z.infer<typeof newCreatorSchema>;

export const newCreatorCampaignSchema = z
  .object({
    name: z.string().trim().min(1).max(LIMITS.clientNameChars),
    kind: z.enum(CREATOR_CAMPAIGN_KINDS),
    brief: z.string().trim().min(1).max(LIMITS.creatorBriefChars),
    product_id: productId,
    starts_on: localDateSchema,
    ends_on: localDateSchema,
  })
  .strict()
  .refine((campaign) => campaign.starts_on <= campaign.ends_on, {
    path: ["ends_on"],
    message: "ends before it starts",
  });
export type NewCreatorCampaign = z.infer<typeof newCreatorCampaignSchema>;

export const bookingTermsSchema = z
  .object({
    fee_paise: paise,
    product_cost_paise: paise,
    coupon_code: z.string().transform(normalCode).pipe(z.string().regex(CREATOR_CODE_PATTERN)).nullable(),
    payment: z.enum(CREATOR_PAYMENTS),
  })
  .strict();
export type BookingTerms = z.infer<typeof bookingTermsSchema>;
export const bookingRequestSchema = bookingTermsSchema.extend({ creator_id: z.uuid() });

export const newDeliverableSchema = z.object({ kind: z.enum(DELIVERABLE_KINDS), due_on: localDateSchema }).strict();
export type NewDeliverable = z.infer<typeof newDeliverableSchema>;

const rightsTerms = {
  starts_on: localDateSchema,
  ends_on: localDateSchema.nullable(),
  proof: z.string().trim().min(1).max(LIMITS.creatorRightsProofChars),
};
export const usageRightsSchema = z
  .discriminatedUnion("kind", [
    z.object({ kind: z.literal("none") }).strict(),
    z.object({ kind: z.literal("organic"), ...rightsTerms }).strict(),
    z.object({ kind: z.literal("paid_ads"), ...rightsTerms }).strict(),
  ])
  .refine((rights) => rights.kind === "none" || rights.ends_on === null || rights.starts_on <= rights.ends_on, {
    path: ["ends_on"],
    message: "ends before it starts",
  });
export type UsageRights = z.infer<typeof usageRightsSchema>;

export type AdRights =
  | { readonly kind: "not_granted" }
  | { readonly kind: "not_started"; readonly startsOn: string }
  | { readonly kind: "expired"; readonly endedOn: string }
  | { readonly kind: "allowed"; readonly endsOn: string | null; readonly expiring: boolean };

export function adRights(rights: UsageRights, today: string): AdRights {
  if (rights.kind !== "paid_ads") return { kind: "not_granted" };
  if (rights.starts_on > today) return { kind: "not_started", startsOn: rights.starts_on };
  if (rights.ends_on === null) return { kind: "allowed", endsOn: null, expiring: false };
  if (rights.ends_on < today) return { kind: "expired", endedOn: rights.ends_on };
  return {
    kind: "allowed",
    endsOn: rights.ends_on,
    expiring: rights.ends_on <= addDays(today, LIMITS.creatorRightsWarnDays),
  };
}

export const deliverableChangeSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("submit_link"), post_url: webAddress }).strict(),
  z
    .object({
      kind: z.literal("approve"),
      disclosure_checked: z.literal(true),
      seen: z
        .object({
          asset_ref: z.string().refine(withinBytes(LIMITS.externalTextBytes)).nullable(),
          post_url: webAddress.nullable(),
        })
        .strict(),
    })
    .strict(),
  z
    .object({
      kind: z.literal("request_changes"),
      feedback: z.string().trim().min(1).max(LIMITS.creatorFeedbackChars),
    })
    .strict(),
  z.object({ kind: z.literal("post"), post_url: webAddress, posted_on: localDateSchema }).strict(),
  z.object({ kind: z.literal("rights"), rights: usageRightsSchema }).strict(),
]);
export type DeliverableChange = z.infer<typeof deliverableChangeSchema>;

const FROM: Readonly<Record<Exclude<DeliverableChange["kind"], "rights">, readonly DeliverableStatus[]>> = {
  submit_link: ["due", "submitted", "changes_requested"],
  approve: ["submitted"],
  request_changes: ["submitted"],
  post: ["approved"],
};
export const UPLOADABLE_STATUSES = FROM.submit_link;

export function changeableFrom(change: DeliverableChange["kind"]): readonly DeliverableStatus[] {
  return change === "rights" ? DELIVERABLE_STATUSES : FROM[change];
}

export function isLate(
  deliverable: { readonly status: DeliverableStatus; readonly dueOn: string },
  today: string,
): boolean {
  return (deliverable.status === "due" || deliverable.status === "changes_requested") && deliverable.dueOn < today;
}

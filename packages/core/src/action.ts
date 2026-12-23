import { z } from "zod";
import { metaRefSchema } from "./ad-drafts.ts";
import { CHECK_KEYS, CONFIDENCES, IMPACT_KINDS, PRIORITIES, SALES_CHANNELS, clientSlugSchema } from "./domain.ts";
import { LIMITS } from "./limits.ts";

export const PROPOSAL_TYPES = [
  "budget_shift",
  "pause_ads",
  "resume_ads",
  "fix_listing",
  "fix_price",
  "content_brief",
  "bid_change",
  "add_negative",
  "retire_creative",
  "creative_brief",
  "create_flow",
  "segment_campaign",
  "copy_change",
  "investigate",
  "test_plan",
  "launch_ads",
] as const;
export type ProposalType = (typeof PROPOSAL_TYPES)[number];

export const EXECUTORS = [
  "meta_mcp",
  "amazon_ads",
  "manual_google",
  "manual_other",
  "n8n_flow",
  "listmonk",
  "chatwoot",
  "none",
] as const;
export type Executor = (typeof EXECUTORS)[number];

export const EVIDENCE_PLATFORMS = ["google_ads", "meta_ads", "ga4", "citeladder"] as const;

const encoder = new TextEncoder();
const text = (max: number) => z.string().trim().min(1).max(max);
const ref = text(LIMITS.actionRefChars);
const positivePaise = z.number().int().positive().safe();
const cellSchema = z.union([z.string(), z.number(), z.boolean(), z.null()]);

const sqlEvidenceSchema = z.object({
  source: z.literal("sql"),
  query: text(LIMITS.sqlQueryChars),
  rows: z.number().int().nonnegative(),
  snapshot: z.array(z.record(z.string(), cellSchema)).max(LIMITS.actionEvidenceSnapshotRows),
});

const platformEvidenceSchemas = EVIDENCE_PLATFORMS.map((platform) =>
  z.object({
    source: z.literal(platform),
    call: ref,
    result: z.record(z.string(), z.unknown()),
  }),
);

export const evidenceSchema = z.discriminatedUnion("source", [sqlEvidenceSchema, ...platformEvidenceSchemas]);
export type Evidence = z.infer<typeof evidenceSchema>;

const briefFields = { brief: text(LIMITS.actionFindingChars) };

export const proposalSchema = z.discriminatedUnion("type", [
  z
    .object({
      type: z.literal("budget_shift"),
      executor: z.enum(["meta_mcp", "amazon_ads", "manual_google", "manual_other"]),
      from: ref,
      to: ref,
      amount_paise_month: positivePaise,
    })
    .refine((proposal) => proposal.from !== proposal.to, { path: ["to"], message: "to must differ from from" }),
  z.object({
    type: z.literal("pause_ads"),
    executor: z.enum(["meta_mcp", "amazon_ads", "manual_google", "manual_other"]),
    targets: z.array(ref).min(1).max(LIMITS.proposalTargets),
  }),
  z.object({
    type: z.literal("resume_ads"),
    executor: z.enum(["meta_mcp", "amazon_ads", "manual_google", "manual_other"]),
    targets: z.array(ref).min(1).max(LIMITS.proposalTargets),
  }),
  z.object({
    type: z.literal("fix_listing"),
    executor: z.enum(["manual_other", "manual_google"]),
    product_id: ref,
    channel: z.enum(SALES_CHANNELS).optional(),
    fields: z.array(ref).min(1).max(LIMITS.proposalTargets),
  }),
  z
    .object({
      type: z.literal("fix_price"),
      executor: z.enum(["manual_other", "manual_google"]),
      product_id: ref,
      channel: z.enum(SALES_CHANNELS).optional(),
      current_paise: positivePaise,
      target_paise: positivePaise,
    })
    .refine((proposal) => proposal.current_paise !== proposal.target_paise, {
      path: ["target_paise"],
      message: "target_paise must differ from current_paise",
    }),
  z.object({ type: z.literal("content_brief"), executor: z.literal("none"), topic: ref, ...briefFields }),
  z.object({
    type: z.literal("bid_change"),
    executor: z.enum(["manual_google", "amazon_ads"]),
    target: ref,
    change_pct: z
      .number()
      .min(LIMITS.bidChangePctMin)
      .max(LIMITS.bidChangePctMax)
      .refine((value) => value !== 0, "change_pct must not be 0"),
  }),
  z.object({
    type: z.literal("add_negative"),
    executor: z.enum(["manual_google", "amazon_ads"]),
    campaign: ref,
    terms: z.array(ref).min(1).max(LIMITS.proposalTargets),
  }),
  z.object({
    type: z.literal("retire_creative"),
    executor: z.enum(["meta_mcp", "manual_other"]),
    creative_id: ref,
  }),
  z.object({ type: z.literal("creative_brief"), executor: z.literal("none"), ...briefFields }),
  z.object({ type: z.literal("create_flow"), executor: z.literal("n8n_flow"), segment_id: ref, template: ref }),
  z.object({
    type: z.literal("segment_campaign"),
    executor: z.enum(["listmonk", "chatwoot"]),
    segment_id: ref,
    ...briefFields,
  }),
  z.object({
    type: z.literal("copy_change"),
    executor: z.literal("manual_other"),
    target: ref,
    current: text(LIMITS.actionFindingChars),
    proposed: text(LIMITS.actionFindingChars),
  }),
  z.object({ type: z.literal("investigate"), executor: z.literal("none"), ...briefFields }),
  z.object({ type: z.literal("test_plan"), executor: z.literal("none"), ...briefFields }),
  z.object({
    type: z.literal("launch_ads"),
    executor: z.literal("meta_mcp"),
    draft_id: z.uuid(),
    ad_sets: z
      .array(
        z.object({
          campaign: metaRefSchema,
          ad_set: metaRefSchema,
          name: text(LIMITS.adSetNameChars).nullable(),
          items: z.array(z.uuid()).min(1).max(LIMITS.metaAdsPerAdSet),
        }),
      )
      .min(1)
      .max(LIMITS.adDraftItems)
      .refine((adSets) => {
        const items = adSets.flatMap((adSet) => adSet.items);
        return new Set(items).size === items.length && items.length <= LIMITS.adDraftItems;
      }, `items must not repeat, and a launch holds at most ${LIMITS.adDraftItems}`)
      .refine(
        (adSets) => new Set(adSets.map((adSet) => adSet.ad_set)).size === adSets.length,
        "each ad set is listed once",
      ),
  }),
]);

export const PERSON_ONLY_PROPOSALS: ReadonlySet<ProposalType> = new Set(["launch_ads"]);
export type Proposal = z.infer<typeof proposalSchema>;

export const measurementSchema = z.object({
  window_days: z.number().int().min(1).max(LIMITS.measurementWindowDaysMax),
  metric: ref,
  query_id: ref,
  params: z.record(z.string(), z.unknown()),
  guardrail: z
    .object({
      metric: ref,
      campaign: ref.optional(),
      op: z.enum([">", ">=", "<", "<="]),
      value: z.number(),
    })
    .optional(),
});
export type Measurement = z.infer<typeof measurementSchema>;

const sendAt = z.iso.datetime({ offset: true });
const engineId = z.number().int().positive();

export const executionInputSchema = z.discriminatedUnion("engine", [
  z.object({ engine: z.literal("listmonk"), campaign_id: engineId, send_at: sendAt }),
  z.object({
    engine: z.literal("chatwoot"),
    inbox_id: engineId,
    label_id: engineId,
    template: z.object({ name: ref, language: ref }),
    body_params: z.record(z.string(), z.string().max(LIMITS.actionRefChars)).default({}),
    send_at: sendAt,
  }),
]);
export type ExecutionInput = z.infer<typeof executionInputSchema>;

export const approvalPayloadSchema = z.object({ execution: executionInputSchema.optional() });

export const fingerprintSchema = text(LIMITS.actionFingerprintBytes).refine(
  (value) => encoder.encode(value).byteLength <= LIMITS.actionFingerprintBytes,
  `fingerprint must be at most ${LIMITS.actionFingerprintBytes} bytes`,
);

export const actionSchema = z.object({
  client_id: clientSlugSchema,
  check: z.enum(CHECK_KEYS),
  title: text(LIMITS.actionTitleChars),
  priority: z.enum(PRIORITIES),
  est_impact_paise_month: z.number().int().nonnegative().safe().nullable(),
  impact_kind: z.enum(IMPACT_KINDS),
  confidence: z.enum(CONFIDENCES),
  finding: text(LIMITS.actionFindingChars),
  reasoning: z.array(text(LIMITS.actionReasoningItemChars)).min(1).max(LIMITS.actionReasoningItems),
  evidence: z.array(evidenceSchema).min(1).max(LIMITS.actionEvidenceItems),
  proposal: proposalSchema,
  measurement: measurementSchema,
  fingerprint: fingerprintSchema,
});
export type ActionInput = z.infer<typeof actionSchema>;

export function actionJsonSchema(): Record<string, unknown> {
  return z.toJSONSchema(actionSchema, { io: "input", unrepresentable: "any" });
}

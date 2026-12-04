import { LIMITS } from "@citeladder/core";
import { z } from "zod";

const json = z.record(z.string(), z.unknown());

export const nodeSchema = z.looseObject({
  id: z.string(),
  name: z.string().min(1),
  type: z.string().min(1),
  parameters: json,
  credentials: z.record(z.string(), z.object({ id: z.string().nullable(), name: z.string() })).optional(),
});
export type N8nNode = z.infer<typeof nodeSchema>;

export const tagSchema = z.object({ id: z.string(), name: z.string() });

export const workflowSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  active: z.boolean(),
  nodes: z.array(nodeSchema),
  connections: json,
  settings: json,
  staticData: json.nullable(),
  tags: z.array(tagSchema).default([]),
});
export type N8nWorkflow = z.infer<typeof workflowSchema>;

export const workflowsResponseSchema = z.object({
  data: z.array(workflowSchema),
  nextCursor: z.string().nullable(),
});

export const tagsResponseSchema = z.object({ data: z.array(tagSchema), nextCursor: z.string().nullable() });

export const createdWorkflowSchema = z.object({ id: z.string().min(1) });
export const tagsAssignedSchema = z.array(tagSchema);

const nodeRunSchema = z.object({
  startTime: z.number().int().nonnegative(),
  executionStatus: z.string().optional(),
  error: z.unknown().optional(),
  data: z.object({ main: z.array(z.array(z.unknown()).nullable()) }).optional(),
});
export type N8nNodeRun = z.infer<typeof nodeRunSchema>;

export const executionSchema = z.object({
  id: z.string(),
  workflowId: z.string(),
  status: z.string(),
  startedAt: z.iso.datetime({ offset: true }).nullable(),
  data: z
    .object({
      resultData: z.object({ runData: z.record(z.string(), z.array(nodeRunSchema)).default({}) }),
    })
    .optional(),
});
export type N8nExecution = z.infer<typeof executionSchema>;

export const executionsResponseSchema = z.object({
  data: z.array(executionSchema),
  nextCursor: z.string().nullable(),
});

export const FLOW_TEMPLATES = ["abandoned_checkout", "welcome_series", "repeat_purchase", "win_back"] as const;
export type FlowTemplate = (typeof FLOW_TEMPLATES)[number];

const seconds = z.number().int().min(1).max(LIMITS.flowWaitSecondsMax);
const offer = {
  offer_code: z
    .string()
    .min(1)
    .max(LIMITS.flowOfferCodeChars)
    .regex(/^[A-Z0-9_-]+$/),
  discount_percent: z.number().int().min(1).max(LIMITS.flowDiscountPercentMax),
};

export const FLOW_PARAMS = {
  abandoned_checkout: z.strictObject({
    remind_after_seconds: seconds,
    offer_after_seconds: seconds,
    exit_after_seconds: seconds,
    ...offer,
  }),
  welcome_series: z.strictObject({ welcome_after_seconds: seconds, offer_after_seconds: seconds, ...offer }),
  repeat_purchase: z.strictObject({ nudge_after_seconds: seconds, ...offer }),
  win_back: z.strictObject({ lapse_after_seconds: seconds, exit_after_seconds: seconds, ...offer }),
} as const satisfies Record<FlowTemplate, z.ZodType>;

export type FlowParams = z.infer<(typeof FLOW_PARAMS)[FlowTemplate]>;
export type FlowParamValue = string | number;

const httpUrl = z.url({ protocol: /^https?$/ });
const positiveId = z.number().int().positive();
const withinBytes = (value: string) => Buffer.byteLength(value, "utf8") <= LIMITS.externalIdBytes;
const externalId = z.string().min(1).refine(withinBytes, `at most ${LIMITS.externalIdBytes} bytes`);

export const flowSettingsSchema = z.strictObject({
  shop_domain: externalId.regex(/^[a-z0-9][a-z0-9.-]*$/),
  shopify_url: httpUrl,
  shopify_api_version: z.string().regex(/^\d{4}-\d{2}$/),
  chatwoot_url: httpUrl,
  chatwoot_account_id: positiveId,
  chatwoot_inbox_id: positiveId,
  whatsapp_template: externalId,
  whatsapp_language: externalId,
  listmonk_url: httpUrl,
  listmonk_template_id: positiveId,
  meta_url: httpUrl,
  meta_audience_id: externalId.regex(/^\d+$/),
});
export type FlowSettings = z.infer<typeof flowSettingsSchema>;

export const CREDENTIAL_ROLES = ["shopify", "chatwoot", "listmonk", "meta"] as const;
export type CredentialRole = (typeof CREDENTIAL_ROLES)[number];

export const flowStaticSchema = z.object({
  global: z.looseObject({
    template: z.enum(FLOW_TEMPLATES),
    client: z.string().optional(),
    flow_ref: externalId.optional(),
    lookback_seconds: z.number().int().nonnegative().optional(),
    params: json,
    settings: json,
  }),
});

export const templateFileSchema = z.object({
  name: z.string().min(1),
  nodes: z.array(nodeSchema).min(2),
  connections: json,
  settings: json,
  staticData: flowStaticSchema,
});
export type TemplateFile = z.infer<typeof templateFileSchema>;

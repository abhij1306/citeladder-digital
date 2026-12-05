import { z } from "zod";
import { evidenceSchema } from "./action.ts";
import { clientSlugSchema } from "./domain.ts";
import { LIMITS } from "./limits.ts";
import { formatInr } from "./money.ts";
import { monthSchema } from "./time.ts";

export const SKILL_KEY_PATTERN = /^[a-z][a-z0-9_]{1,39}$/;
export const skillKeySchema = z.string().regex(SKILL_KEY_PATTERN, "skill key must match [a-z][a-z0-9_]{1,39}");

export const SKILL_RUN_STATUSES = ["queued", "running", "ok", "failed", "budget_stopped"] as const;
export type SkillRunStatus = (typeof SKILL_RUN_STATUSES)[number];
export const OPEN_SKILL_RUN_STATUSES = ["queued", "running"] as const satisfies readonly SkillRunStatus[];

export const SKILL_RUN_JOB = "skill_run";
export const DEFAULT_SKILL_DAILY_CAP_PAISE = 150_000;
export const DEFAULT_INR_PER_USD = 90;
const MICROS_PER_PAISE_AT_ONE_RUPEE = 10_000;

export function skillRunJobId(skillRunId: string): string {
  return `${SKILL_RUN_JOB}--${skillRunId}`;
}

export const skillRunPayloadSchema = z.object({ clientId: clientSlugSchema, skillRunId: z.uuid() });
export type SkillRunPayload = z.infer<typeof skillRunPayloadSchema>;

export function usdMicrosToPaise(micros: number, inrPerUsd: number): number {
  return Math.ceil((micros * inrPerUsd) / MICROS_PER_PAISE_AT_ONE_RUPEE);
}

const rateSchema = z.object({
  INR_PER_USD: z.preprocess(
    (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
    z.coerce.number().positive().max(LIMITS.inrPerUsdMax).default(DEFAULT_INR_PER_USD),
  ),
});

export function inrPerUsdFromEnv(env: Readonly<Record<string, string | undefined>>): number {
  return rateSchema.parse(env).INR_PER_USD;
}

const text = (max: number) => z.string().trim().min(1).max(max);
const inputKey = z.string().regex(/^[a-z][a-z0-9_]{0,31}$/);
const PLATFORMS = ["google", "meta"] as const;
const CAMPAIGN_REF = /^(google|meta):[A-Za-z0-9_-]{1,64}$/;
export const ALL_CAMPAIGNS = "all";

export const skillInputFieldSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("period_days"),
    key: inputKey,
    label: text(LIMITS.skillTitleChars),
    default: z.number().int().min(1).max(LIMITS.periodDaysMax),
  }),
  z.object({
    kind: z.literal("campaign"),
    key: inputKey,
    label: text(LIMITS.skillTitleChars),
    platform: z.enum(PLATFORMS),
  }),
  z.object({
    kind: z.literal("account"),
    key: inputKey,
    label: text(LIMITS.skillTitleChars),
    platform: z.enum(PLATFORMS),
  }),
  z.object({ kind: z.literal("product"), key: inputKey, label: text(LIMITS.skillTitleChars) }),
  z.object({ kind: z.literal("url"), key: inputKey, label: text(LIMITS.skillTitleChars) }),
  z.object({ kind: z.literal("month"), key: inputKey, label: text(LIMITS.skillTitleChars) }),
]);
export type SkillInputField = z.infer<typeof skillInputFieldSchema>;

export const skillInputsSchema = z.object({
  fields: z
    .array(skillInputFieldSchema)
    .max(LIMITS.skillInputFields)
    .refine((fields) => new Set(fields.map((field) => field.key)).size === fields.length, "input keys are unique"),
});
export type SkillInputs = z.infer<typeof skillInputsSchema>;

export type SkillInputValues = Readonly<Record<string, string | number | null>>;

function fieldParser(field: SkillInputField): z.ZodType<string | number | null> {
  switch (field.kind) {
    case "period_days":
      return z.number().int().min(1).max(LIMITS.periodDaysMax).default(field.default);
    case "campaign":
      return z
        .union([z.literal(ALL_CAMPAIGNS), z.string().regex(CAMPAIGN_REF).startsWith(`${field.platform}:`)])
        .default(ALL_CAMPAIGNS);
    case "account":
      return z.string().trim().min(1).max(LIMITS.externalIdBytes).nullable().default(null);
    case "product":
      return z.string().trim().min(1).max(LIMITS.externalIdBytes);
    case "url":
      return z
        .url({ protocol: /^https?$/ })
        .max(LIMITS.skillUrlChars)
        .nullable()
        .default(null);
    case "month":
      return monthSchema.nullable().default(null);
    default: {
      const unreachable: never = field;
      return unreachable;
    }
  }
}

export function skillInputValuesSchema(inputs: SkillInputs): z.ZodType<SkillInputValues> {
  return z.strictObject(Object.fromEntries(inputs.fields.map((field) => [field.key, fieldParser(field)])));
}

export const skillFindingSchema = z.object({
  title: text(LIMITS.actionTitleChars),
  detail: text(LIMITS.actionFindingChars),
  evidence: z.array(evidenceSchema).min(1).max(LIMITS.actionEvidenceItems),
});
export type SkillFinding = z.infer<typeof skillFindingSchema>;

export const skillReportDraftSchema = z.object({
  answer: text(LIMITS.skillAnswerChars),
  findings: z.array(skillFindingSchema).max(LIMITS.skillFindings),
  caveats: z.array(text(LIMITS.actionReasoningItemChars)).max(LIMITS.skillCaveats).default([]),
});
export type SkillReportDraft = z.infer<typeof skillReportDraftSchema>;

export const raisedActionSchema = z.object({ action_id: z.uuid(), fingerprint: z.string(), title: z.string() });

export const skillReportSchema = skillReportDraftSchema.extend({
  actions_raised: z.array(raisedActionSchema),
  partial: z.boolean(),
});
export type SkillReport = z.infer<typeof skillReportSchema>;

function cell(value: string): string {
  return value.replaceAll("|", String.raw`\|`).replaceAll(/\s+/g, " ");
}

export function reportMarkdown(title: string, report: SkillReport): string {
  return [
    `# ${title}${report.partial ? " (partial)" : ""}`,
    "",
    report.answer,
    "",
    "## Findings",
    "",
    ...(report.findings.length === 0
      ? ["None."]
      : [
          "| Finding | Detail |",
          "| --- | --- |",
          ...report.findings.map((f) => `| ${cell(f.title)} | ${cell(f.detail)} |`),
        ]),
    "",
    "## Actions raised",
    "",
    ...(report.actions_raised.length === 0 ? ["None."] : report.actions_raised.map((action) => `- ${action.title}`)),
    ...(report.caveats.length === 0 ? [] : ["", "## Caveats", "", ...report.caveats.map((caveat) => `- ${caveat}`)]),
    "",
  ].join("\n");
}

export const SKILL_RESERVE_USD_MICROS_PER_TOKEN = 10;

export type SkillCap = { readonly spentPaise: number; readonly reservedPaise: number; readonly capPaise: number };

export function capReached(cap: SkillCap): boolean {
  return cap.spentPaise + cap.reservedPaise >= cap.capPaise;
}

export function capReason(cap: SkillCap): string {
  if (cap.spentPaise >= cap.capPaise) {
    return `Today's skill spend for this client is ${formatInr(cap.spentPaise)}, which has reached the daily cap of ${formatInr(cap.capPaise)}. Skills can run again tomorrow.`;
  }
  return `Today's skill spend for this client is ${formatInr(cap.spentPaise)} and runs in progress may use up to ${formatInr(cap.reservedPaise)}, which would reach the daily cap of ${formatInr(cap.capPaise)}. Try again when they finish.`;
}

const FENCE = "```";

function unfenced(text: string): string {
  const trimmed = text.trim();
  if (!trimmed.startsWith(FENCE) || !trimmed.endsWith(FENCE)) return trimmed;
  const firstBreak = trimmed.indexOf("\n");
  return firstBreak === -1 ? trimmed : trimmed.slice(firstBreak + 1, -FENCE.length).trim();
}

export function reportJson(text: string): unknown {
  try {
    return JSON.parse(unfenced(text));
  } catch {
    return undefined;
  }
}

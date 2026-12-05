import { z } from "zod";
import { clientSlugSchema, PLATFORMS } from "./domain.ts";
import { LIMITS } from "./limits.ts";
import { localDateSchema, zonedInstant } from "./time.ts";

export const ENGINE_WRITE_QUEUE = "engine_writes";
export const CAMPAIGN_WRITE_JOB = "campaign_write";
export const FLOW_WRITE_JOB = "flow_write";
export const SEGMENT_WRITE_JOB = "segment_write";

const key = z.uuid();
const LOCAL_TIME = /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):([0-5]\d)$/;

export function localTimeToInstant(value: string, timeZone: string): Date | null {
  const match = LOCAL_TIME.exec(value);
  const date = localDateSchema.safeParse(match?.[1]);
  if (match === null || !date.success) return null;
  const minutes = Number(match[2]) * 60 + Number(match[3]);
  return zonedInstant(date.data, minutes, timeZone);
}

export const CAMPAIGN_VERBS = ["schedule", "pause", "test"] as const;
export type CampaignVerb = (typeof CAMPAIGN_VERBS)[number];

export const testRecipientsSchema = z.array(z.email()).min(1).max(LIMITS.testSendRecipients);

const scheduleChange = z.object({ verb: z.literal("schedule"), at: z.string().regex(LOCAL_TIME), key });
const pauseChange = z.object({ verb: z.literal("pause"), key });
const testChange = z.object({ verb: z.literal("test"), to: testRecipientsSchema, key });

export const campaignChangeSchema = z.discriminatedUnion("verb", [scheduleChange, pauseChange, testChange]);
export type CampaignChange = z.output<typeof campaignChangeSchema>;

export const campaignBodySchemas = {
  schedule: scheduleChange.omit({ verb: true }).transform((body) => ({ verb: "schedule" as const, ...body })),
  pause: pauseChange.omit({ verb: true }).transform((body) => ({ verb: "pause" as const, ...body })),
  test: testChange.omit({ verb: true }).transform((body) => ({ verb: "test" as const, ...body })),
} satisfies Record<CampaignVerb, z.ZodType<CampaignChange, unknown>>;

function decoded(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

const campaignIdSchema = z
  .string()
  .min(1)
  .refine((value) => new TextEncoder().encode(value).length <= LIMITS.externalIdBytes);

export const campaignRefSchema = z.object({ platform: z.enum(PLATFORMS), campaignId: campaignIdSchema });
export type CampaignRef = z.output<typeof campaignRefSchema>;

export const campaignRefParamSchema = z.string().transform((raw, context) => {
  const value = decoded(raw);
  const separator = value.indexOf(":");
  const parsed = campaignRefSchema.safeParse({
    platform: value.slice(0, separator),
    campaignId: value.slice(separator + 1),
  });
  if (separator < 1 || !parsed.success) {
    context.addIssue({ code: "custom", message: "expected platform:id" });
    return z.NEVER;
  }
  return parsed.data;
});

const paramValue = z.union([z.string(), z.number()]);

export const flowChangeSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("active"), active: z.boolean(), key }),
  z
    .object({
      kind: z.literal("params"),
      expected: z.record(z.string(), paramValue),
      params: z.record(z.string(), paramValue).refine((params) => Object.keys(params).length > 0),
      key,
    })
    .refine((change) => Object.keys(change.params).every((name) => Object.hasOwn(change.expected, name)), {
      path: ["expected"],
    }),
]);
export type FlowChangeRequest = z.output<typeof flowChangeSchema>;

const segmentName = z
  .string()
  .trim()
  .min(1)
  .max(LIMITS.segmentNameChars)
  .regex(/[a-z0-9]/i);

export const newSegmentSchema = z.discriminatedUnion("who", [
  z.object({ name: segmentName, who: z.literal("email"), key }),
  z.object({ name: segmentName, who: z.literal("whatsapp"), key }),
  z.object({
    name: segmentName,
    who: z.literal("city"),
    city: z.string().trim().min(1).max(LIMITS.segmentCityChars),
    key,
  }),
]);
export type NewSegment = z.output<typeof newSegmentSchema>;

const actor = z.string().trim().min(1).max(LIMITS.emailBytes);
const requestedAt = z.iso.datetime();
const flowRef = z
  .string()
  .min(1)
  .refine((value) => new TextEncoder().encode(value).length <= LIMITS.externalIdBytes);

export const campaignWritePayloadSchema = z
  .object({ clientId: clientSlugSchema, actor, requestedAt, ref: campaignRefSchema, change: campaignChangeSchema })
  .strict();
export const flowWritePayloadSchema = z
  .object({ clientId: clientSlugSchema, actor, requestedAt, flowRef, change: flowChangeSchema })
  .strict();
export const segmentWritePayloadSchema = z
  .object({ clientId: clientSlugSchema, actor, requestedAt, segment: newSegmentSchema })
  .strict();
export type CampaignWritePayload = z.infer<typeof campaignWritePayloadSchema>;
export type FlowWritePayload = z.infer<typeof flowWritePayloadSchema>;
export type SegmentWritePayload = z.infer<typeof segmentWritePayloadSchema>;

export const engineWriteOutcomeSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("applied"), ref: z.string() }),
  z.object({ kind: z.literal("unchanged"), ref: z.string() }),
  z.object({ kind: z.literal("drifted"), note: z.string() }),
  z.object({ kind: z.literal("refused"), note: z.string() }),
  z.object({ kind: z.literal("not_connected") }),
  z.object({ kind: z.literal("unsupported") }),
  z.object({ kind: z.literal("past") }),
  z.object({ kind: z.literal("expired") }),
  z.object({ kind: z.literal("failed") }),
]);
export type EngineWriteOutcome = z.output<typeof engineWriteOutcomeSchema>;

export const engineAnswerSchema = z.object({
  outcome: z.union([
    engineWriteOutcomeSchema,
    z.object({ kind: z.literal("queued") }),
    z.object({ kind: z.literal("unavailable") }),
  ]),
});
export type EngineAnswer = z.output<typeof engineAnswerSchema>["outcome"];

export type EngineWriteRequest =
  | { readonly job: typeof CAMPAIGN_WRITE_JOB; readonly payload: CampaignWritePayload }
  | { readonly job: typeof FLOW_WRITE_JOB; readonly payload: FlowWritePayload }
  | { readonly job: typeof SEGMENT_WRITE_JOB; readonly payload: SegmentWritePayload };

export type EngineWriteAudit = {
  readonly verb: string;
  readonly target: string;
  readonly detail: Readonly<Record<string, unknown>>;
};

export function engineWriteAudit(request: EngineWriteRequest): EngineWriteAudit {
  switch (request.job) {
    case CAMPAIGN_WRITE_JOB: {
      const { clientId, ref, change } = request.payload;
      return {
        verb: `campaign.${change.verb}`,
        target: `campaign:${clientId}:${ref.platform}:${ref.campaignId}`,
        detail: {},
      };
    }
    case FLOW_WRITE_JOB: {
      const { clientId, flowRef, change } = request.payload;
      return {
        verb: `flow.${change.kind}`,
        target: `flow:${clientId}:${flowRef}`,
        detail: { change: change.kind === "active" ? { active: change.active } : change.params },
      };
    }
    case SEGMENT_WRITE_JOB: {
      const { clientId, segment } = request.payload;
      return { verb: "segment.create", target: `segment:${clientId}:${segment.name}`, detail: { who: segment.who } };
    }
    default: {
      const unreachable: never = request;
      return unreachable;
    }
  }
}

function requestKey(request: EngineWriteRequest): string {
  switch (request.job) {
    case CAMPAIGN_WRITE_JOB:
    case FLOW_WRITE_JOB:
      return request.payload.change.key;
    case SEGMENT_WRITE_JOB:
      return request.payload.segment.key;
    default: {
      const unreachable: never = request;
      return unreachable;
    }
  }
}

export function engineWriteJobId(request: EngineWriteRequest): string {
  return `${request.job}--${request.payload.clientId}--${requestKey(request)}`;
}

export function parseEngineWrite(job: { readonly name: string; readonly data: unknown }): EngineWriteRequest {
  switch (job.name) {
    case CAMPAIGN_WRITE_JOB:
      return { job: CAMPAIGN_WRITE_JOB, payload: campaignWritePayloadSchema.parse(job.data) };
    case FLOW_WRITE_JOB:
      return { job: FLOW_WRITE_JOB, payload: flowWritePayloadSchema.parse(job.data) };
    case SEGMENT_WRITE_JOB:
      return { job: SEGMENT_WRITE_JOB, payload: segmentWritePayloadSchema.parse(job.data) };
    default:
      throw new Error(`unknown engine write job ${job.name}`);
  }
}

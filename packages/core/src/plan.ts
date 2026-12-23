import { z } from "zod";
import { goalMetricSchema } from "./goals.ts";
import { LIMITS } from "./limits.ts";
import { localDateSchema } from "./time.ts";

export const PLAN_STATUSES = ["planned", "in_progress", "done", "dropped"] as const;
export type PlanStatus = (typeof PLAN_STATUSES)[number];
export const OPEN_PLAN_STATUSES = ["planned", "in_progress"] as const satisfies readonly PlanStatus[];

const optionalText = z
  .string()
  .trim()
  .max(LIMITS.planTextChars)
  .nullable()
  .transform((text) => (text === "" ? null : text));

const shared = {
  why: optionalText,
  metric: goalMetricSchema.nullable(),
  dueOn: localDateSchema,
};
const work = {
  title: z.string().trim().min(1).max(LIMITS.actionTitleChars),
  status: z.enum(PLAN_STATUSES),
  outcome: optionalText,
};

export const newPlanItemSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("action"), actionId: z.uuid(), ...shared }),
  z.object({ kind: z.literal("work"), ...work, ...shared }),
]);
export type NewPlanItem = z.output<typeof newPlanItemSchema>;

export const planChangeSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("action"), ...shared }),
  z.object({ kind: z.literal("work"), ...work, ...shared }),
  z.object({ kind: z.literal("remove") }),
]);
export type PlanChange = z.output<typeof planChangeSchema>;

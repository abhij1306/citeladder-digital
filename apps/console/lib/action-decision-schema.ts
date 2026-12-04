import { executionInputSchema, LIMITS } from "@citeladder/core";
import { z } from "zod";
import { DECLINE_REASONS } from "./decline-reasons";

export const ACTION_VERBS = ["approve", "decline", "done"] as const;
export type ActionVerb = (typeof ACTION_VERBS)[number];

const note = z
  .string()
  .trim()
  .max(LIMITS.declineReasonChars)
  .optional()
  .transform((value) => (value === "" ? undefined : value));

export const approveSchema = z.strictObject({
  note,
  edits: z
    .strictObject({
      amount_paise_month: z.number().int().positive().safe().optional(),
      target_paise: z.number().int().positive().safe().optional(),
      change_pct: z.number().min(LIMITS.bidChangePctMin).max(LIMITS.bidChangePctMax).optional(),
    })
    .optional(),
  execution: executionInputSchema.optional(),
});

export const declineSchema = z
  .strictObject({ reason: z.enum(DECLINE_REASONS), note })
  .refine((body) => body.reason !== "Other" || body.note !== undefined, { path: ["note"], message: "say why" });

export const doneSchema = z.strictObject({ note });

import { LIMITS } from "@citeladder/core";
import { z } from "zod";

export const UNIT_SECONDS = { minutes: 60, hours: 3_600, days: 86_400 } as const;
export type WaitUnit = keyof typeof UNIT_SECONDS;

export type ParamSpec =
  | { readonly kind: "wait"; readonly key: string; readonly label: string; readonly unit: WaitUnit }
  | { readonly kind: "code"; readonly key: "offer_code"; readonly label: string }
  | { readonly kind: "percent"; readonly key: "discount_percent"; readonly label: string };

export const CODE_PARAM: ParamSpec = { kind: "code", key: "offer_code", label: "Offer code" };
export const PERCENT_PARAM: ParamSpec = { kind: "percent", key: "discount_percent", label: "Discount (%)" };

export function waitParam(key: string, input: { label: string; unit: WaitUnit }): ParamSpec {
  return { kind: "wait", key, label: `${input.label} (${input.unit})`, unit: input.unit };
}

const waitSchema = (unit: WaitUnit) =>
  z.coerce
    .number()
    .positive()
    .transform((value) => Math.round(value * UNIT_SECONDS[unit]))
    .pipe(z.number().int().min(1).max(LIMITS.flowWaitSecondsMax));

const codeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .min(1)
  .max(LIMITS.flowOfferCodeChars)
  .regex(/^[A-Z0-9_-]+$/);

const percentSchema = z.coerce.number().int().min(1).max(LIMITS.flowDiscountPercentMax);

export function paramSchema(spec: ParamSpec): z.ZodType<string | number, unknown> {
  switch (spec.kind) {
    case "wait":
      return waitSchema(spec.unit);
    case "code":
      return codeSchema;
    case "percent":
      return percentSchema;
    default: {
      const unreachable: never = spec;
      return unreachable;
    }
  }
}

export function inputValue(spec: ParamSpec, value: unknown): string {
  if (spec.kind === "wait") return typeof value === "number" ? String(value / UNIT_SECONDS[spec.unit]) : "";
  return typeof value === "number" || typeof value === "string" ? String(value) : "";
}

export function paramError(spec: ParamSpec): string {
  switch (spec.kind) {
    case "wait":
      return `Enter a wait above 0 ${spec.unit}, up to ${LIMITS.flowWaitSecondsMax / UNIT_SECONDS.days} days.`;
    case "code":
      return `Use up to ${LIMITS.flowOfferCodeChars} capital letters, digits, dashes or underscores.`;
    case "percent":
      return `Enter a whole percent from 1 to ${LIMITS.flowDiscountPercentMax}.`;
    default: {
      const unreachable: never = spec;
      return unreachable;
    }
  }
}

const paramValue = z.union([z.string(), z.number()]);
const key = z.uuid();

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

import { z } from "zod";
import { ALERT_RULE_SPECS, type AlertRule } from "./alerts.ts";
import { LIMITS } from "./limits.ts";

const INDIA_MOBILE = /^[6-9]\d{9}$/;
const INTERNATIONAL = /^[1-9]\d{9,14}$/;

const digitsOf = (typed: string) => typed.replaceAll(/\D/gu, "").replace(/^0+/, "");

function fullNumber(typed: string): string {
  const digits = digitsOf(typed);
  const hasCountryCode = /^\(?(\+|00)/.test(typed);
  return !hasCountryCode && INDIA_MOBILE.test(digits) ? `91${digits}` : digits;
}

const whatsappNumberSchema = z
  .string()
  .trim()
  .max(LIMITS.emailBytes)
  .regex(/^[\d\s()+-]+$/, "use digits only")
  .transform(fullNumber)
  .pipe(z.string().regex(INTERNATIONAL, "use the number with its country code"));

const wants = { alerts: z.boolean(), dailySummary: z.boolean() };
const wantsSomething = (row: { readonly alerts: boolean; readonly dailySummary: boolean }) =>
  row.alerts || row.dailySummary;

export const newAlertRecipientSchema = z
  .discriminatedUnion("channel", [
    z.object({
      channel: z.literal("email"),
      address: z.string().trim().toLowerCase().pipe(z.email().max(LIMITS.emailBytes)),
      ...wants,
    }),
    z.object({
      channel: z.literal("whatsapp"),
      address: whatsappNumberSchema,
      agreed: z.literal(true),
      ...wants,
    }),
  ])
  .refine(wantsSomething, { path: ["alerts"], message: "choose at least one message" });
export type NewAlertRecipient = z.output<typeof newAlertRecipientSchema>;

export const alertRecipientChangeSchema = z.object(wants);
export type AlertRecipientChange = z.output<typeof alertRecipientChangeSchema>;

export function alertRuleChangeSchema(rule: AlertRule) {
  const limit = ALERT_RULE_SPECS[rule].threshold;
  return z.object({
    enabled: z.boolean(),
    threshold: limit === null ? z.null() : z.number().int().min(limit.min).max(limit.max),
  });
}

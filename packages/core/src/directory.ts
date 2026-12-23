import { z } from "zod";
import { BUSINESS_MODELS, DEFAULT_BUSINESS_MODEL, USER_ROLES, clientSlugSchema } from "./domain.ts";
import { LIMITS } from "./limits.ts";
import { DEFAULT_TIMEZONE, timeZoneSchema } from "./time.ts";

export const newClientSchema = z.object({
  slug: clientSlugSchema,
  name: z.string().trim().min(1).max(LIMITS.clientNameChars),
  timezone: timeZoneSchema.default(DEFAULT_TIMEZONE),
  businessModel: z.enum(BUSINESS_MODELS).default(DEFAULT_BUSINESS_MODEL),
});
export type NewClient = z.input<typeof newClientSchema>;

export const userEmailSchema = z
  .email()
  .max(LIMITS.emailBytes)
  .transform((email) => email.toLowerCase());

export const newUserSchema = z.object({
  email: userEmailSchema,
  name: z.string().trim().min(1).max(LIMITS.userNameChars),
  role: z.enum(USER_ROLES),
});
export type NewUser = z.input<typeof newUserSchema>;

export const userChangeSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("role"), role: z.enum(USER_ROLES) }),
  z.object({ kind: z.literal("active"), active: z.boolean() }),
]);
export type UserChange = z.infer<typeof userChangeSchema>;

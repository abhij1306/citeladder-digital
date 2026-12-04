import { z } from "zod";

const teamDomainSchema = z
  .string()
  .trim()
  .min(1)
  .transform((value) => (value.startsWith("https://") ? value : `https://${value}`))
  .pipe(z.url({ protocol: /^https$/ }))
  .transform((value) => new URL(value).origin);

const authEnvSchema = z.discriminatedUnion("AUTH_MODE", [
  z.object({ AUTH_MODE: z.literal("dev") }).transform(() => ({ mode: "dev" as const })),
  z
    .object({
      AUTH_MODE: z.literal("access"),
      CF_ACCESS_TEAM_DOMAIN: teamDomainSchema,
      CF_ACCESS_AUD: z.string().trim().min(1),
    })
    .transform((env) => ({
      mode: "access" as const,
      issuer: env.CF_ACCESS_TEAM_DOMAIN,
      audience: env.CF_ACCESS_AUD,
    })),
]);

export type AuthConfig = z.output<typeof authEnvSchema>;
export type AccessConfig = Extract<AuthConfig, { mode: "access" }>;

export function authConfigFromEnv(env: Readonly<Record<string, string | undefined>> = process.env): AuthConfig {
  const mode = env["AUTH_MODE"]?.trim();
  return authEnvSchema.parse({ ...env, AUTH_MODE: mode === undefined || mode === "" ? "access" : mode });
}

export const DEV_USER_COOKIE = "cl_dev_user";
export const LAST_CLIENT_COOKIE = "cl_last_client";
export const THEME_COOKIE = "cl_theme";
export const ACCESS_JWT_HEADER = "cf-access-jwt-assertion";

import { z } from "zod";
import { AIRBYTE_SOURCES, clientEnvName, clientSlugSchema, type AirbyteSource, type ConnectionKind } from "./domain.ts";
import { LIMITS } from "./limits.ts";

export const DIRECT_SOURCES = AIRBYTE_SOURCES;
export type DirectSource = AirbyteSource;

export const DIRECT_AUTHS = ["app", "token", "service_account", "oauth"] as const;
export type DirectAuth = (typeof DIRECT_AUTHS)[number];

export const PULL_STATES = ["waiting", "running", "done", "failed"] as const;
export type PullState = (typeof PULL_STATES)[number];

export const SOURCE_KIND: Readonly<Record<DirectSource, ConnectionKind>> = {
  shopify: "shopify",
  facebook_marketing: "meta_ads",
  google_ads: "google_ads",
};

export function sourceOfKind(kind: ConnectionKind): DirectSource | undefined {
  return DIRECT_SOURCES.find((source) => SOURCE_KIND[source] === kind);
}

const SHOP_NAME = /^[a-z0-9][a-z0-9-]{0,59}$/;
const META_ACCOUNT = /^\d{1,30}$/;
const GOOGLE_CUSTOMER = /^\d{10}$/;

export function normalizeAccount(source: DirectSource, text: string): string | null {
  const value = text.trim().toLowerCase();
  switch (source) {
    case "shopify": {
      const host = value.replace(/^https?:\/\//, "").split("/")[0] ?? "";
      const name = host.replace(/\.myshopify\.com$/, "");
      return SHOP_NAME.test(name) ? `${name}.myshopify.com` : null;
    }
    case "facebook_marketing": {
      const id = value.replace(/^act_/, "");
      return META_ACCOUNT.test(id) ? `act_${id}` : null;
    }
    case "google_ads": {
      const id = value.replaceAll(/[\s-]/g, "");
      return GOOGLE_CUSTOMER.test(id) ? `${id.slice(0, 3)}-${id.slice(3, 6)}-${id.slice(6)}` : null;
    }
    default: {
      const unreachable: never = source;
      return unreachable;
    }
  }
}

const account = (source: DirectSource) =>
  z.string().transform((text, context) => {
    const normal = normalizeAccount(source, text);
    if (normal !== null) return normal;
    context.addIssue({ code: "custom", message: "not an account of this platform" });
    return z.NEVER;
  });

const publicId = z
  .string()
  .trim()
  .min(1)
  .max(LIMITS.externalIdBytes)
  .regex(/^[\x21-\x7e]+$/);
const secret = z
  .string()
  .trim()
  .min(1)
  .max(LIMITS.secretValueBytes)
  .regex(/^[\x21-\x7e]+$/);
const managerId = z
  .string()
  .default("")
  .transform((text) => text.replaceAll(/[\s-]/g, ""))
  .refine((digits) => digits === "" || GOOGLE_CUSTOMER.test(digits))
  .transform((digits) => (digits === "" ? null : digits));

const pageId = z
  .string()
  .trim()
  .default("")
  .refine((digits) => digits === "" || META_ACCOUNT.test(digits))
  .transform((digits) => (digits === "" ? null : digits));

export const serviceAccountKeySchema = z.object({
  type: z.literal("service_account"),
  client_email: z.email(),
  private_key: z.string().startsWith("-----BEGIN PRIVATE KEY-----"),
});

export function parseServiceAccountKey(text: string): z.infer<typeof serviceAccountKeySchema> | null {
  try {
    return serviceAccountKeySchema.safeParse(JSON.parse(text)).data ?? null;
  } catch {
    return null;
  }
}

const serviceAccountKey = z
  .string()
  .trim()
  .max(LIMITS.secretValueBytes)
  .refine((text) => parseServiceAccountKey(text) !== null);

export const directCredentialsSchema = z.union([
  z.strictObject({
    source: z.literal("shopify"),
    auth: z.literal("app"),
    account: account("shopify"),
    clientId: publicId,
    clientSecret: secret,
  }),
  z.strictObject({
    source: z.literal("shopify"),
    auth: z.literal("token"),
    account: account("shopify"),
    token: secret,
  }),
  z.strictObject({
    source: z.literal("facebook_marketing"),
    auth: z.literal("token"),
    account: account("facebook_marketing"),
    token: secret,
    pageId,
  }),
  z.strictObject({
    source: z.literal("google_ads"),
    auth: z.literal("service_account"),
    account: account("google_ads"),
    managerId,
    key: serviceAccountKey,
  }),
  z.strictObject({
    source: z.literal("google_ads"),
    auth: z.literal("oauth"),
    account: account("google_ads"),
    managerId,
    clientId: publicId,
    clientSecret: secret,
    refreshToken: secret,
  }),
]);
export type DirectCredentials = z.output<typeof directCredentialsSchema>;

export const DEFAULT_META_GRAPH_BASE = "https://graph.facebook.com/v27.0";

export const directSettingsSchema = z.object({
  clientId: z.string().nullable().default(null),
  managerId: z.string().nullable().default(null),
  pageId: z.string().nullable().default(null),
});
export type DirectSettings = z.infer<typeof directSettingsSchema>;

export const SECRET_PREFIXES = {
  shopifyClientSecret: "SHOPIFY_CLIENT_SECRET",
  shopifyToken: "SHOPIFY_ADMIN_TOKEN",
  metaToken: "META_ACCESS_TOKEN",
  googleKey: "GOOGLE_ADS_SERVICE_ACCOUNT",
  googleClientSecret: "GOOGLE_ADS_CLIENT_SECRET",
  googleRefreshToken: "GOOGLE_ADS_REFRESH_TOKEN",
} as const;

export const SOURCE_SECRET_PREFIXES: Readonly<Record<DirectSource, readonly string[]>> = {
  shopify: [SECRET_PREFIXES.shopifyClientSecret, SECRET_PREFIXES.shopifyToken],
  facebook_marketing: [SECRET_PREFIXES.metaToken],
  google_ads: [SECRET_PREFIXES.googleKey, SECRET_PREFIXES.googleClientSecret, SECRET_PREFIXES.googleRefreshToken],
};

export function clientSecretName(prefix: string, clientSlug: string): string {
  return clientEnvName({ prefix, clientSlug });
}

export const SOURCE_TEST_STATES = ["ok", "warning", "failed"] as const;
export const sourceTestSchema = z.object({
  steps: z.array(z.object({ name: z.string(), state: z.enum(SOURCE_TEST_STATES), detail: z.string() })),
});
export type SourceTest = z.infer<typeof sourceTestSchema>;
export type SourceTestStep = SourceTest["steps"][number];

export function testPassed(test: SourceTest): boolean {
  return test.steps.length > 0 && test.steps.every((step) => step.state !== "failed");
}

export const TEST_SOURCE_JOB = "test_source";
export const directSourceJobSchema = z.object({ clientId: clientSlugSchema, source: z.enum(DIRECT_SOURCES) });
export type DirectSourceJob = z.infer<typeof directSourceJobSchema>;

export function testSourceJobId(job: DirectSourceJob & { readonly at: Date }): string {
  return [TEST_SOURCE_JOB, job.clientId, job.source, job.at.toISOString().replaceAll(/\D/g, "")].join("--");
}

export function credentialProblems(input: unknown): readonly string[] {
  const parsed = directCredentialsSchema.safeParse(input);
  if (parsed.success) return [];
  const named = parsed.error.issues
    .flatMap((issue) => (issue.code === "invalid_union" ? issue.errors : [[issue]]))
    .map((branch) => branch.map((issue) => String(issue.path[0] ?? "")))
    .find((fields) => !fields.includes("source") && !fields.includes("auth"));
  return [...new Set(named ?? [])].filter((field) => field !== "");
}

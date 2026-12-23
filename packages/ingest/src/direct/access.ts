import {
  clientEnvName,
  DEFAULT_META_GRAPH_BASE,
  normalizeAccount,
  parseServiceAccountKey,
  SECRET_PREFIXES,
  SHOPIFY_WEBHOOK_SECRET_PREFIX,
  type DirectSource,
  type Logger,
} from "@citeladder/core";
import { defaultSleep, trimSlashes, type Fetch } from "@citeladder/core/http";
import { loadSecret, SecretUnreadableError, type Database, type DirectSourceRow, type SecretBox } from "@citeladder/db";
import { z } from "zod";
import { SourceAccessError, type SourceHttp } from "./http.ts";

export const SHOPIFY_API_VERSION = "2026-10";
export const DEFAULT_GOOGLE_ADS_BASE = "https://googleads.googleapis.com/v26";
export const DEFAULT_GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";

const optionalUrl = z
  .string()
  .default("")
  .transform((text) => text.trim())
  .pipe(z.union([z.literal(""), z.url({ protocol: /^https?$/ })]));

const basesSchema = z.object({
  SHOPIFY_API_BASE: optionalUrl,
  META_GRAPH_BASE_URL: optionalUrl,
  GOOGLE_ADS_API_BASE: optionalUrl,
  GOOGLE_OAUTH_TOKEN_URL: optionalUrl,
});

export type SourceBases = {
  readonly shopify: (shop: string) => string;
  readonly meta: string;
  readonly googleAds: string;
  readonly googleToken: string;
};

export function sourceBasesFromEnv(env: NodeJS.ProcessEnv): SourceBases {
  const parsed = basesSchema.parse(env);
  const either = (value: string, fallback: string) => trimSlashes(value === "" ? fallback : value);
  return {
    shopify: (shop) => either(parsed.SHOPIFY_API_BASE, `https://${shop}`),
    meta: either(parsed.META_GRAPH_BASE_URL, DEFAULT_META_GRAPH_BASE),
    googleAds: either(parsed.GOOGLE_ADS_API_BASE, DEFAULT_GOOGLE_ADS_BASE),
    googleToken: either(parsed.GOOGLE_OAUTH_TOKEN_URL, DEFAULT_GOOGLE_TOKEN_URL),
  };
}

export type DirectDeps = {
  readonly db: Database;
  readonly box: SecretBox | null;
  readonly bases: SourceBases;
  readonly http: SourceHttp;
  readonly now: () => Date;
};

const SOURCE_TIMEOUT_MS = 60_000;

export function directDepsFromEnv(
  env: NodeJS.ProcessEnv,
  input: {
    readonly db: Database;
    readonly box: SecretBox | null;
    readonly fetch: Fetch;
    readonly logger: Logger;
    readonly now: () => Date;
  },
): DirectDeps {
  return {
    db: input.db,
    box: input.box,
    bases: sourceBasesFromEnv(env),
    http: {
      fetch: input.fetch,
      logger: input.logger,
      retry: { attempts: 4, baseDelayMs: 1_000, sleep: defaultSleep },
      timeoutMs: SOURCE_TIMEOUT_MS,
    },
    now: input.now,
  };
}

type ShopifyAccess = {
  readonly source: "shopify";
  readonly shop: string;
  readonly login:
    | { readonly kind: "app"; readonly clientId: string; readonly clientSecret: string }
    | { readonly kind: "token"; readonly token: string };
};
type MetaAccess = { readonly source: "facebook_marketing"; readonly accountId: string; readonly token: string };
type GoogleAccess = {
  readonly source: "google_ads";
  readonly customerId: string;
  readonly managerId: string | null;
  readonly login:
    | { readonly kind: "service_account"; readonly email: string; readonly privateKey: string }
    | {
        readonly kind: "oauth";
        readonly clientId: string;
        readonly clientSecret: string;
        readonly refreshToken: string;
      };
};
export type SourceAccess = ShopifyAccess | MetaAccess | GoogleAccess;
export type AccessOf<S extends DirectSource> = Extract<SourceAccess, { source: S }>;

export const SOURCE_NAMES: Readonly<Record<DirectSource, string>> = {
  shopify: "Shopify",
  facebook_marketing: "Meta",
  google_ads: "Google Ads",
};

const digitsOf = (text: string) => text.replaceAll(/\D/g, "");

export async function loadAccess(
  deps: Pick<DirectDeps, "db" | "box">,
  row: Pick<DirectSourceRow, "clientId" | "source" | "account" | "auth" | "settings">,
): Promise<SourceAccess> {
  const { box } = deps;
  if (box === null) throw new SourceAccessError("APP_ENCRYPTION_KEY is not set on the worker");
  const missing = () => new SourceAccessError(`Enter the ${SOURCE_NAMES[row.source]} credentials again`);
  const stored = async (prefix: string): Promise<string | null> => {
    try {
      return await loadSecret(deps.db, { box, name: clientEnvName({ prefix, clientSlug: row.clientId }) });
    } catch (error) {
      if (!(error instanceof SecretUnreadableError)) throw error;
      throw new SourceAccessError(
        `The stored ${SOURCE_NAMES[row.source]} credentials cannot be opened. Run deploy/upgrade.sh on the server, then enter them again`,
      );
    }
  };
  const read = async (prefix: string): Promise<string> => {
    const value = await stored(prefix);
    if (value === null) throw missing();
    return value;
  };
  const shopifyAppSecret = async () =>
    (await stored(SECRET_PREFIXES.shopifyClientSecret)) ?? read(SHOPIFY_WEBHOOK_SECRET_PREFIX);
  const account = normalizeAccount(row.source, row.account);
  if (account === null) throw new SourceAccessError(`${row.account} is not a ${SOURCE_NAMES[row.source]} account`);
  const appId = () => {
    if (row.settings.clientId === null) throw missing();
    return row.settings.clientId;
  };
  switch (row.source) {
    case "shopify":
      return {
        source: row.source,
        shop: account,
        login:
          row.auth === "app"
            ? { kind: "app", clientId: appId(), clientSecret: await shopifyAppSecret() }
            : { kind: "token", token: await read(SECRET_PREFIXES.shopifyToken) },
      };
    case "facebook_marketing":
      return { source: row.source, accountId: digitsOf(account), token: await read(SECRET_PREFIXES.metaToken) };
    case "google_ads": {
      const target = { source: row.source, customerId: digitsOf(account), managerId: row.settings.managerId };
      if (row.auth !== "service_account") {
        const [clientSecret, refreshToken] = await Promise.all([
          read(SECRET_PREFIXES.googleClientSecret),
          read(SECRET_PREFIXES.googleRefreshToken),
        ]);
        return { ...target, login: { kind: "oauth", clientId: appId(), clientSecret, refreshToken } };
      }
      const key = parseServiceAccountKey(await read(SECRET_PREFIXES.googleKey));
      if (key === null) throw missing();
      return {
        ...target,
        login: { kind: "service_account", email: key.client_email, privateKey: key.private_key },
      };
    }
    default: {
      const unreachable: never = row.source;
      return unreachable;
    }
  }
}

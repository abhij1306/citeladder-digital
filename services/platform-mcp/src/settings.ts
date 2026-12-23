import type { Logger } from "@citeladder/core";
import { directAccounts, loadSecrets, withDirectAccounts, type Database, type SecretBox } from "@citeladder/db";

export type Settings = Readonly<Record<string, string | undefined>>;
export type SettingsSource = () => Promise<Settings>;
export type SettingsLayer = (env: Settings) => Settings;

const GATEWAY_SECRET = /^(?:META_ACCESS_TOKEN_|GOOGLE_ADS_|GA4_|CITELADDER_)[A-Z0-9_]+$/;

export function isGatewaySecretName(name: string): boolean {
  return GATEWAY_SECRET.test(name);
}

export function storedSecretsLoader(db: Database, input: { readonly box: SecretBox; readonly logger: Logger }) {
  return async (): Promise<SettingsLayer> => {
    const [stored, accounts] = await db.transaction(
      async (tx) => [await loadSecrets(tx, input.box), await directAccounts(tx, null)] as const,
      { isolationLevel: "repeatable read", accessMode: "read only" },
    );
    const unreadable = stored.unreadable.filter((name) => isGatewaySecretName(name));
    if (unreadable.length > 0) {
      input.logger.error("stored platform tokens cannot be decrypted with APP_ENCRYPTION_KEY", {
        names: unreadable.join(","),
      });
    }
    const secrets = Object.fromEntries(Object.entries(stored.values).filter(([name]) => isGatewaySecretName(name)));
    return (env) => withDirectAccounts(overlay(env, secrets), { accounts, secrets });
  };
}

function overlay(env: Settings, stored: Settings): Settings {
  const unset = Object.entries(stored).filter(([name]) => (env[name]?.trim() ?? "") === "");
  return { ...env, ...Object.fromEntries(unset) };
}

export function cachedSettings(input: {
  readonly env: Settings;
  readonly load: (() => Promise<SettingsLayer>) | null;
  readonly ttlMs: number;
  readonly logger: Logger;
  readonly now?: () => number;
}): SettingsSource {
  const now = input.now ?? Date.now;
  let cached: { readonly at: number; readonly settings: Settings } | null = null;
  let pending: Promise<Settings> | null = null;
  const refresh = async (load: () => Promise<SettingsLayer>): Promise<Settings> => {
    try {
      cached = { at: now(), settings: (await load())(input.env) };
    } catch (error) {
      input.logger.error("stored platform tokens could not be read", {
        error: error instanceof Error ? error.message : String(error),
      });
      if (cached === null) return input.env;
      cached = { at: now(), settings: cached.settings };
    }
    return cached.settings;
  };
  return () => {
    if (input.load === null) return Promise.resolve(input.env);
    if (cached !== null && now() - cached.at < input.ttlMs) return Promise.resolve(cached.settings);
    pending ??= refresh(input.load).finally(() => {
      pending = null;
    });
    return pending;
  };
}

import { amazonAdsFromEnv, type AmazonAdsConfig } from "@citeladder/adapters/amazon-ads";
import { assetStoreFromEnv, type AssetStore } from "@citeladder/adapters/asset-store";
import { chatwootAccount, chatwootHttpFromEnv, type ChatwootConfig } from "@citeladder/adapters/chatwoot";
import { blankToNull, memoryLedger, parseSetting, type HttpSettings } from "@citeladder/adapters/kit";
import { listmonkHttpFromEnv, type ListmonkConfig } from "@citeladder/adapters/listmonk";
import { metaAdsTargetFromEnv, type MetaAdsConfig } from "@citeladder/adapters/meta-ads";
import {
  flowSettingsSchema,
  n8nHttpFromEnv,
  type CredentialRole,
  type FlowSettings,
  type N8nConfig,
} from "@citeladder/adapters/n8n";
import { clientEnvName } from "@citeladder/core";
import { directAccounts, accountSecrets, withDirectAccounts, type Database, type SecretBox } from "@citeladder/db";
import { z } from "zod";
import { configured, NOT_CONFIGURED, type Configured } from "../configured.ts";

export type FlowTarget = {
  readonly cfg: N8nConfig;
  readonly settings: FlowSettings;
  readonly credentials: Readonly<Record<CredentialRole, string>>;
};

export type ExecutionTargets = {
  readonly meta: Configured<MetaAdsConfig>;
  readonly amazonAds: Configured<AmazonAdsConfig>;
  readonly listmonk: Configured<ListmonkConfig>;
  readonly chatwoot: Configured<ChatwootConfig>;
  readonly n8n: Configured<FlowTarget>;
  readonly adAssets: Configured<AssetStore>;
};

type TargetSettings = HttpSettings & { readonly now: () => Date };
export type TargetScope = { readonly clientId: string; readonly timeZone: string };
export type ExecutionTargetSource = (scope: TargetScope) => ExecutionTargets | Promise<ExecutionTargets>;

export const NO_TARGETS: ExecutionTargets = {
  meta: NOT_CONFIGURED,
  amazonAds: NOT_CONFIGURED,
  listmonk: NOT_CONFIGURED,
  chatwoot: NOT_CONFIGURED,
  n8n: NOT_CONFIGURED,
  adAssets: NOT_CONFIGURED,
};

const jsonText = z.string().transform((text, context) => {
  try {
    const value: unknown = JSON.parse(text);
    return value;
  } catch {
    context.addIssue({ code: "custom", message: "must be JSON" });
    return z.NEVER;
  }
});
const credentialId = z.string().min(1);
const credentialsSchema = z.strictObject({
  shopify: credentialId,
  chatwoot: credentialId,
  listmonk: credentialId,
  meta: credentialId,
}) satisfies z.ZodType<Record<CredentialRole, string>>;

function jsonSetting<T>(
  env: NodeJS.ProcessEnv,
  input: { readonly name: string; readonly schema: z.ZodType<T> },
): T | null {
  const raw = blankToNull(env[input.name]);
  return raw === null ? null : parseSetting(input.name, { schema: jsonText.pipe(input.schema), value: raw });
}

function chatwootTarget(
  env: NodeJS.ProcessEnv,
  input: { readonly scope: TargetScope; readonly settings: TargetSettings },
): ChatwootConfig | null {
  const { scope, settings } = input;
  const http = chatwootHttpFromEnv(env, settings);
  if (http === null) return null;
  const account = chatwootAccount(env, scope.clientId);
  if (account.kind === "invalid") throw new Error(`${account.variable} is not a positive integer`);
  return account.kind === "unset"
    ? null
    : { http, accountId: account.accountId, timeZone: scope.timeZone, now: settings.now };
}

function flowTarget(
  env: NodeJS.ProcessEnv,
  input: { readonly scope: TargetScope; readonly settings: TargetSettings },
): FlowTarget | null {
  const { clientId, timeZone } = input.scope;
  const http = n8nHttpFromEnv(env, input.settings);
  if (http === null) return null;
  const settings = jsonSetting(env, {
    name: clientEnvName({ prefix: "N8N_FLOW_SETTINGS", clientSlug: clientId }),
    schema: flowSettingsSchema,
  });
  const credentials = jsonSetting(env, {
    name: clientEnvName({ prefix: "N8N_FLOW_CREDENTIALS", clientSlug: clientId }),
    schema: credentialsSchema,
  });
  return settings === null || credentials === null
    ? null
    : { cfg: { http, clientSlug: clientId, timeZone, now: input.settings.now }, settings, credentials };
}

export function connectedTargets(
  db: Database,
  input: { readonly env: NodeJS.ProcessEnv; readonly box: SecretBox | null; readonly settings: TargetSettings },
): ExecutionTargetSource {
  const { env, box, settings } = input;
  const ledger = memoryLedger();
  return async (scope) => {
    const connected = box === null ? [] : await directAccounts(db, scope.clientId);
    const accounts = connected.filter((account) => account.source === "facebook_marketing");
    const secrets = box === null ? {} : await accountSecrets(db, { box, accounts });
    return executionTargetsFromEnv(
      { NODE_ENV: env.NODE_ENV, ...withDirectAccounts(env, { accounts, secrets }) },
      settings,
      ledger,
    )(scope);
  };
}

export function executionTargetsFromEnv(
  env: NodeJS.ProcessEnv,
  settings: TargetSettings,
  ledger = memoryLedger(),
): (scope: TargetScope) => ExecutionTargets {
  return (scope) => {
    const clientSlug = scope.clientId;
    return {
      meta: configured(() => {
        const meta = metaAdsTargetFromEnv(env, { clientSlug, settings });
        return meta === null ? null : { ...meta, ledger };
      }),
      amazonAds: configured(() => amazonAdsFromEnv(env, { clientSlug, settings })),
      listmonk: configured(() => {
        const http = listmonkHttpFromEnv(env, settings);
        return http === null ? null : { http, clientSlug, timeZone: scope.timeZone, now: settings.now, ledger };
      }),
      chatwoot: configured(() => chatwootTarget(env, { scope, settings })),
      n8n: configured(() => flowTarget(env, { scope, settings })),
      adAssets: configured(() => assetStoreFromEnv(env, settings.fetch)),
    };
  };
}

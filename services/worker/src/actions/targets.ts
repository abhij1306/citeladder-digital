import { amazonAdsFromEnv, type AmazonAdsConfig } from "@citeladder/adapters/amazon-ads";
import { assetStoreFromEnv, type AssetStore } from "@citeladder/adapters/asset-store";
import { chatwootAccount, chatwootHttpFromEnv, type ChatwootConfig } from "@citeladder/adapters/chatwoot";
import { blankToNull, memoryLedger, type HttpSettings, type IdempotencyLedger } from "@citeladder/adapters/kit";
import { listmonkHttpFromEnv, type ListmonkConfig } from "@citeladder/adapters/listmonk";
import { metaAdsTargetFromEnv, type MetaAdsConfig } from "@citeladder/adapters/meta-ads";
import {
  flowSettingsSchema,
  n8nHttpFromEnv,
  type CredentialRole,
  type FlowSettings,
  type N8nConfig,
} from "@citeladder/adapters/n8n";
import { z } from "zod";

export type FlowTarget = {
  readonly cfg: N8nConfig;
  readonly settings: FlowSettings;
  readonly credentials: Readonly<Record<CredentialRole, string>>;
};

export type ExecutionTargets = {
  readonly meta: MetaAdsConfig | null;
  readonly amazonAds: AmazonAdsConfig | null;
  readonly listmonk: ListmonkConfig | null;
  readonly chatwoot: ChatwootConfig | null;
  readonly n8n: FlowTarget | null;
  readonly adAssets: AssetStore | null;
};

export type TargetScope = { readonly clientId: string; readonly timeZone: string };
export type ExecutionTargetSource = (scope: TargetScope) => ExecutionTargets;

export const NO_TARGETS: ExecutionTargets = {
  meta: null,
  amazonAds: null,
  listmonk: null,
  chatwoot: null,
  n8n: null,
  adAssets: null,
};

const credentialId = z.string().min(1);
const credentialsSchema = z.strictObject({
  shopify: credentialId,
  chatwoot: credentialId,
  listmonk: credentialId,
  meta: credentialId,
}) satisfies z.ZodType<Record<CredentialRole, string>>;

function envSuffix(slug: string): string {
  return slug.toUpperCase().replaceAll("-", "_");
}

function jsonEnv<T>(env: NodeJS.ProcessEnv, input: { readonly name: string; readonly schema: z.ZodType<T> }): T | null {
  const raw = blankToNull(env[input.name]);
  return raw === null ? null : input.schema.parse(JSON.parse(raw));
}

function amazonAdsTarget(
  env: NodeJS.ProcessEnv,
  input: { readonly clientSlug: string; readonly settings: HttpSettings; readonly ledger: IdempotencyLedger },
): AmazonAdsConfig | null {
  try {
    return amazonAdsFromEnv(env, input);
  } catch (error) {
    input.settings.logger.warn("amazon ads is misconfigured", {
      clientId: input.clientSlug,
      reason: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}

function adAssetStore(env: NodeJS.ProcessEnv, settings: HttpSettings): AssetStore | null {
  try {
    return assetStoreFromEnv(env, settings.fetch);
  } catch (error) {
    settings.logger.warn("ad asset store is not configured", {
      reason: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}

export function executionTargetsFromEnv(
  env: NodeJS.ProcessEnv,
  settings: HttpSettings & { readonly now: () => Date },
): ExecutionTargetSource {
  const ledger: IdempotencyLedger = memoryLedger();
  const listmonkHttp = listmonkHttpFromEnv(env, settings);
  const chatwootHttp = chatwootHttpFromEnv(env, settings);
  const n8nHttp = n8nHttpFromEnv(env, settings);
  const adAssets = adAssetStore(env, settings);
  return ({ clientId, timeZone }) => {
    const meta = metaAdsTargetFromEnv(env, { clientSlug: clientId, settings });
    const account = chatwootAccount(env, clientId);
    const suffix = envSuffix(clientId);
    const flowSettings = jsonEnv(env, { name: `N8N_FLOW_SETTINGS_${suffix}`, schema: flowSettingsSchema });
    const credentials = jsonEnv(env, { name: `N8N_FLOW_CREDENTIALS_${suffix}`, schema: credentialsSchema });
    const scope = { clientSlug: clientId, timeZone, now: settings.now };
    return {
      meta: meta === null ? null : { ...meta, ledger },
      amazonAds: amazonAdsTarget(env, { clientSlug: clientId, settings, ledger }),
      listmonk: listmonkHttp === null ? null : { http: listmonkHttp, ...scope, ledger },
      chatwoot:
        chatwootHttp === null || account.kind !== "set"
          ? null
          : { http: chatwootHttp, accountId: account.accountId, timeZone, now: settings.now },
      n8n:
        n8nHttp === null || flowSettings === null || credentials === null
          ? null
          : { cfg: { http: n8nHttp, ...scope }, settings: flowSettings, credentials },
      adAssets,
    };
  };
}

import { amazonAdsFromEnv, amazonAdsHealth } from "@citeladder/adapters/amazon-ads";
import { amazonSpCredentialsFromEnv, amazonSpHealth, openAmazonSp } from "@citeladder/adapters/amazon-sp";
import { chatwoot, chatwootAccount, chatwootHttpFromEnv } from "@citeladder/adapters/chatwoot";
import { citeladderHealth, citeladderHttpFromEnv } from "@citeladder/adapters/citeladder";
import { flipkartCredentialsFromEnv, flipkartHealth } from "@citeladder/adapters/flipkart-seller";
import { blankToNull, memoryLedger, type EngineHttp, type HealthResult } from "@citeladder/adapters/kit";
import { listmonk, listmonkHttpFromEnv } from "@citeladder/adapters/listmonk";
import { metaAdsHealth, metaAdsTargetFromEnv } from "@citeladder/adapters/meta-ads";
import { n8n, n8nHttpFromEnv } from "@citeladder/adapters/n8n";
import { postiz, postizHttpFromEnv } from "@citeladder/adapters/postiz";
import { twenty, twentyHttpFromEnv } from "@citeladder/adapters/twenty";
import { addDays, LIMITS, localDate, MARKETPLACE_CHANNELS, zonedMidnight } from "@citeladder/core";
import { cleanObject, contactKeyer, newestReportDay, REPORT_FORMATS, type Database } from "@citeladder/db";
import { sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import type { EngineSettings } from "../engine-sources.ts";
import type { ConnectionProbe, ConnectionTarget, ProbeResult } from "./connections.ts";

type FreshnessKind = "shopify" | "google_ads" | "meta_ads" | "ga4" | "whatsapp";

const FRESH_DAYS: Readonly<Record<FreshnessKind, number>> = {
  shopify: LIMITS.connectionFreshDays,
  google_ads: LIMITS.connectionFreshDays,
  meta_ads: LIMITS.connectionFreshDays,
  ga4: LIMITS.connectionFreshDays,
  whatsapp: LIMITS.connectionMessagingFreshDays,
};

const SOURCE_LABEL: Readonly<Record<FreshnessKind, string>> = {
  shopify: "Shopify orders",
  google_ads: "Google Ads daily stats",
  meta_ads: "Meta Ads daily stats",
  ga4: "GA4 AI referral sessions",
  whatsapp: "WhatsApp campaign stats",
};

function newestDayQuery(target: ConnectionTarget, kind: FreshnessKind): SQL {
  const table = (name: string) => cleanObject(target.clientId, name);
  switch (kind) {
    case "shopify":
      return sql`select (max(created_at) at time zone ${target.timeZone})::date::text as newest from ${table("orders")} where channel = 'shopify'`;
    case "google_ads":
      return sql`select max(date)::text as newest from ${table("ad_daily")} where platform = 'google'`;
    case "meta_ads":
      return sql`select max(date)::text as newest from ${table("ad_daily")} where platform = 'meta'`;
    case "ga4":
      return sql`select max(date)::text as newest from ${table("ai_referrals_daily")}`;
    case "whatsapp":
      return sql`select max(date)::text as newest from ${table("messaging_daily")} where channel = 'whatsapp'`;
    default: {
      const unreachable: never = kind;
      return unreachable;
    }
  }
}

const newestSchema = z.array(z.object({ newest: z.string().nullable() }));

export async function freshness(
  db: Database,
  input: { readonly target: ConnectionTarget; readonly kind: FreshnessKind; readonly now: Date },
): Promise<ProbeResult> {
  const rows = newestSchema.parse(await db.execute(newestDayQuery(input.target, input.kind)));
  const newest = rows[0]?.newest ?? null;
  const label = SOURCE_LABEL[input.kind];
  if (newest === null) return { kind: "down", reason: `No ${label} in the warehouse yet` };
  const oldestFresh = addDays(localDate(input.now, input.target.timeZone), -FRESH_DAYS[input.kind]);
  if (newest < oldestFresh) return { kind: "down", reason: `${label} last arrived for ${newest}` };
  return { kind: "fresh", detail: `${label} up to ${newest}`, dataAt: zonedMidnight(newest, input.target.timeZone) };
}

const reportChannelSchema = z.enum(MARKETPLACE_CHANNELS);

export async function reportFreshness(
  db: Database,
  input: { readonly target: ConnectionTarget; readonly now: Date },
): Promise<ProbeResult> {
  const channel = reportChannelSchema.safeParse(input.target.externalRef.trim().toLowerCase());
  if (!channel.success || !REPORT_FORMATS.some((entry) => entry.channel === channel.data)) {
    return { kind: "down", reason: `"${input.target.externalRef}" is not a channel with report uploads` };
  }
  const newest = await newestReportDay(db, { clientId: input.target.clientId, channel: channel.data });
  if (newest === null) return { kind: "down", reason: `No ${channel.data} report imported yet` };
  const oldestFresh = addDays(localDate(input.now, input.target.timeZone), -LIMITS.reportFreshDays);
  if (newest < oldestFresh) return { kind: "down", reason: `${channel.data} reports last cover ${newest}` };
  return {
    kind: "fresh",
    detail: `${channel.data} reports up to ${newest}`,
    dataAt: zonedMidnight(newest, input.target.timeZone),
  };
}

function notConfigured(variables: string): ProbeResult {
  return { kind: "not_configured", reason: `Not configured: set ${variables}` };
}

type Built<T> = { readonly kind: "built"; readonly value: T } | { readonly kind: "failed"; readonly reason: string };

function build<T>(make: () => T): Built<T> {
  try {
    return { kind: "built", value: make() };
  } catch (error) {
    return { kind: "failed", reason: error instanceof Error ? error.message : String(error) };
  }
}

async function withHttp(
  make: () => EngineHttp | null,
  input: { readonly variables: string; readonly check: (http: EngineHttp) => Promise<HealthResult> },
): Promise<ProbeResult> {
  const http = build(make);
  if (http.kind === "failed") return { kind: "down", reason: http.reason };
  if (http.value === null) return notConfigured(input.variables);
  return input.check(http.value);
}

function flipkartProbe(
  env: NodeJS.ProcessEnv,
  input: { readonly target: ConnectionTarget; readonly settings: EngineSettings },
): Promise<ProbeResult> {
  const { target, settings } = input;
  const suffix = slugSuffix(target.clientId);
  const credentials = build(() => flipkartCredentialsFromEnv(env, target.clientId));
  if (credentials.kind === "failed") return Promise.resolve({ kind: "down", reason: credentials.reason });
  if (credentials.value === null) {
    return Promise.resolve(notConfigured(`FLIPKART_APP_ID_${suffix} and FLIPKART_CLIENT_SECRET_${suffix}`));
  }
  return flipkartHealth(credentials.value, { settings, now: settings.now(), timeZone: target.timeZone });
}

function slugSuffix(clientId: string): string {
  return clientId.toUpperCase().replaceAll("-", "_");
}

async function amazonSpProbe(
  env: NodeJS.ProcessEnv,
  input: { readonly target: ConnectionTarget; readonly settings: EngineSettings },
): Promise<ProbeResult> {
  const credentials = build(() => amazonSpCredentialsFromEnv(env, input.target.clientId));
  if (credentials.kind === "failed") return { kind: "down", reason: credentials.reason };
  if (credentials.value === null) {
    const suffix = slugSuffix(input.target.clientId);
    return notConfigured(
      `AMAZON_SP_API_BASE, AMAZON_SP_CLIENT_ID, AMAZON_SP_CLIENT_SECRET and AMAZON_SP_REFRESH_TOKEN_${suffix}`,
    );
  }
  try {
    const cfg = await openAmazonSp(credentials.value, { sellerId: input.target.externalRef, settings: input.settings });
    return await amazonSpHealth(cfg);
  } catch (error) {
    return { kind: "down", reason: error instanceof Error ? error.message : String(error) };
  }
}

function amazonAdsProbe(
  env: NodeJS.ProcessEnv,
  input: { readonly target: ConnectionTarget; readonly settings: EngineSettings },
): Promise<ProbeResult> {
  const suffix = slugSuffix(input.target.clientId);
  const cfg = build(() =>
    amazonAdsFromEnv(env, { clientSlug: input.target.clientId, settings: input.settings, ledger: memoryLedger() }),
  );
  if (cfg.kind === "failed") return Promise.resolve({ kind: "down", reason: cfg.reason });
  if (cfg.value === null) {
    return Promise.resolve(
      notConfigured(
        `AMAZON_ADS_API_BASE, AMAZON_ADS_CLIENT_ID, AMAZON_ADS_CLIENT_SECRET, AMAZON_ADS_REFRESH_TOKEN_${suffix} and AMAZON_ADS_PROFILE_ID_${suffix}`,
      ),
    );
  }
  if (cfg.value.profileId !== input.target.externalRef) {
    return Promise.resolve({
      kind: "down",
      reason: `This connection is profile ${input.target.externalRef} but AMAZON_ADS_PROFILE_ID_${suffix} is ${cfg.value.profileId}`,
    });
  }
  return amazonAdsHealth(cfg.value);
}

export function connectionProbeFromEnv(
  env: NodeJS.ProcessEnv,
  deps: { readonly db: Database; readonly settings: EngineSettings; readonly contactKeySecret: string },
): ConnectionProbe {
  const { db, settings } = deps;
  return async (target) => {
    const suffix = slugSuffix(target.clientId);
    switch (target.kind) {
      case "listmonk":
        return withHttp(() => listmonkHttpFromEnv(env, settings), {
          variables: "LISTMONK_BASE_URL, LISTMONK_API_USER and LISTMONK_API_TOKEN",
          check: (http) =>
            listmonk.health({
              http,
              clientSlug: target.clientId,
              timeZone: target.timeZone,
              now: settings.now,
              ledger: memoryLedger(),
            }),
        });
      case "chatwoot": {
        const account = chatwootAccount(env, target.clientId);
        if (account.kind === "invalid")
          return { kind: "down", reason: `${account.variable} is not a positive integer` };
        if (account.kind === "unset") return notConfigured(`CHATWOOT_ACCOUNT_ID_${suffix}`);
        return withHttp(() => chatwootHttpFromEnv(env, settings), {
          variables: "CHATWOOT_BASE_URL and CHATWOOT_API_TOKEN",
          check: (http) =>
            chatwoot.health({ http, accountId: account.accountId, timeZone: target.timeZone, now: settings.now }),
        });
      }
      case "twenty":
        return withHttp(() => twentyHttpFromEnv(env, { clientSlug: target.clientId, settings }), {
          variables: `TWENTY_BASE_URL and TWENTY_API_KEY_${suffix}`,
          check: (http) => twenty.health({ http, contactKey: contactKeyer(deps.contactKeySecret, target.clientId) }),
        });
      case "n8n":
        return withHttp(() => n8nHttpFromEnv(env, settings), {
          variables: "N8N_BASE_URL and N8N_API_KEY",
          check: (http) =>
            n8n.health({ http, clientSlug: target.clientId, timeZone: target.timeZone, now: settings.now }),
        });
      case "postiz":
        return withHttp(() => postizHttpFromEnv(env, { clientSlug: target.clientId, settings }), {
          variables: `POSTIZ_BASE_URL and POSTIZ_API_KEY_${suffix}`,
          check: (http) => postiz.health({ http, now: settings.now }),
        });
      case "citeladder":
        return withHttp(() => citeladderHttpFromEnv(env, settings), {
          variables: "CITELADDER_API_BASE and CITELADDER_API_TOKEN",
          check: (http) => citeladderHealth({ http, projectId: target.externalRef }),
        });
      case "amazon_sp":
        return amazonSpProbe(env, { target, settings });
      case "amazon_ads":
        return amazonAdsProbe(env, { target, settings });
      case "meta_ads": {
        const meta = build(() => metaAdsTargetFromEnv(env, { clientSlug: target.clientId, settings }));
        if (meta.kind === "failed") return { kind: "down", reason: meta.reason };
        if (meta.value === null) {
          if (blankToNull(env[`META_ACCESS_TOKEN_${suffix}`]) !== null) {
            return {
              kind: "down",
              reason: `Set META_GRAPH_BASE_URL and META_AD_ACCOUNT_${suffix} for this Meta token`,
            };
          }
          return freshness(db, { target, kind: "meta_ads", now: settings.now() });
        }
        const connected = target.externalRef.replace(/^act_/, "");
        if (connected !== meta.value.adAccountId) {
          return {
            kind: "down",
            reason: `This connection is act_${connected} but META_AD_ACCOUNT_${suffix} is act_${meta.value.adAccountId}`,
          };
        }
        return metaAdsHealth({ ...meta.value, ledger: memoryLedger() });
      }
      case "flipkart_seller":
        return flipkartProbe(env, { target, settings });
      case "report_upload":
        return reportFreshness(db, { target, now: settings.now() });
      case "shopify":
      case "google_ads":
      case "ga4":
      case "whatsapp":
        return freshness(db, { target, kind: target.kind, now: settings.now() });
      default: {
        const unreachable: never = target.kind;
        return unreachable;
      }
    }
  };
}

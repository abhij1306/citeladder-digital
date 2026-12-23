import { blankToNull, engineHttp, parseBaseUrl, requestJson, type EngineHttp } from "@citeladder/adapters/kit";
import {
  cappedRows,
  LIMITS,
  toolRatio,
  type ToolWindow,
  clientEnvName,
  parseServiceAccountKey,
} from "@citeladder/core";
import { GOOGLE_ADS_SCOPE } from "@citeladder/core/google-assertion";
import { z } from "zod";
import { DEFAULT_GOOGLE_TOKEN_URL, type GoogleGrant } from "@citeladder/adapters/google-oauth";
import {
  byKey,
  definePlatform,
  NUMERIC_ID,
  readCapError,
  requireSettings,
  ToolInputError,
  type ConnectContext,
} from "./host.ts";
import type { Settings } from "./settings.ts";

export const DEFAULT_GOOGLE_ADS_API_BASE = "https://googleads.googleapis.com/v26";
const MICROS_PER_PAISE = 10_000;

export type GoogleAdsTarget = { readonly customerId: string; readonly http: () => Promise<EngineHttp> };

const int64 = z.union([z.string(), z.number()]).transform(Number);
const rowSchema = z.object({
  campaign: z.object({
    id: z.union([z.string(), z.number()]).transform(String),
    name: z.string().optional(),
    status: z.string().optional(),
    advertisingChannelType: z.string().optional(),
  }),
  campaignBudget: z.object({ amountMicros: int64.optional() }).optional(),
  searchTermView: z.object({ searchTerm: z.string() }).optional(),
  segments: z.object({ date: z.string() }).optional(),
  metrics: z
    .object({
      costMicros: int64.default(0),
      impressions: int64.default(0),
      clicks: int64.default(0),
      conversions: z.number().default(0),
      conversionsValue: z.number().default(0),
      searchBudgetLostImpressionShare: z.number().optional(),
    })
    .default({ costMicros: 0, impressions: 0, clicks: 0, conversions: 0, conversionsValue: 0 }),
});
type Row = z.infer<typeof rowSchema>;
const streamSchema = z.array(z.object({ results: z.array(rowSchema).optional() }));

type Login =
  | { readonly kind: "ready"; readonly grant: GoogleGrant }
  | { readonly kind: "missing"; readonly missing: readonly string[] };

function loginFrom(env: Settings, clientSlug: string): Login {
  const named = (prefix: string) => clientEnvName({ prefix, clientSlug });
  const tokenUrl = blankToNull(env["GOOGLE_OAUTH_TOKEN_URL"]) ?? DEFAULT_GOOGLE_TOKEN_URL;
  const key = parseServiceAccountKey(env[named("GOOGLE_ADS_SERVICE_ACCOUNT")] ?? "");
  if (key !== null) {
    const service = { email: key.client_email, privateKey: key.private_key, scope: GOOGLE_ADS_SCOPE };
    return { kind: "ready", grant: { kind: "service_account", tokenUrl, service } };
  }
  const own = (prefix: string) => blankToNull(env[named(prefix)]) ?? env[prefix];
  const refresh = named("GOOGLE_ADS_REFRESH_TOKEN");
  const settings = requireSettings({
    GOOGLE_ADS_CLIENT_ID: own("GOOGLE_ADS_CLIENT_ID"),
    GOOGLE_ADS_CLIENT_SECRET: own("GOOGLE_ADS_CLIENT_SECRET"),
    [refresh]: env[refresh],
  });
  if (settings.missing.length > 0) return { kind: "missing", missing: settings.missing };
  return {
    kind: "ready",
    grant: {
      kind: "refresh_token",
      tokenUrl,
      clientId: settings.value("GOOGLE_ADS_CLIENT_ID"),
      clientSecret: settings.value("GOOGLE_ADS_CLIENT_SECRET"),
      refreshToken: settings.value(refresh),
    },
  };
}

function connect(env: Settings, context: ConnectContext) {
  const named = (prefix: string) => clientEnvName({ prefix, clientSlug: context.clientId });
  const customer = named("GOOGLE_ADS_CUSTOMER_ID");
  const settings = requireSettings({ [customer]: env[customer] }, [customer]);
  const login = loginFrom(env, context.clientId);
  if (settings.missing.length > 0 || login.kind === "missing") {
    const missing = [...(login.kind === "missing" ? login.missing : []), ...settings.missing];
    return { kind: "not_connected" as const, missing };
  }
  const { grant } = login;
  const baseUrl = parseBaseUrl(
    "GOOGLE_ADS_API_BASE",
    blankToNull(env["GOOGLE_ADS_API_BASE"]) ?? DEFAULT_GOOGLE_ADS_API_BASE,
  );
  const manager = blankToNull(env[named("GOOGLE_ADS_LOGIN_CUSTOMER_ID")] ?? env["GOOGLE_ADS_LOGIN_CUSTOMER_ID"]);
  const developerToken = blankToNull(env["GOOGLE_ADS_DEVELOPER_TOKEN"]);
  const http = async () =>
    engineHttp(
      {
        engine: "google_ads",
        baseUrl,
        headers: {
          authorization: `Bearer ${await context.tokens.accessToken(grant, context.http)}`,
          ...(developerToken === null ? {} : { "developer-token": developerToken }),
          ...(manager === null ? {} : { "login-customer-id": manager.replaceAll("-", "") }),
        },
      },
      context.http,
    );
  const customerId = settings.value(customer).replaceAll("-", "");
  return { kind: "connected" as const, target: { customerId, http } };
}

async function searchCapped(target: GoogleAdsTarget, query: string) {
  const batches = await requestJson(await target.http(), {
    method: "POST",
    path: `/customers/${target.customerId}/googleAds:searchStream`,
    body: { query: `${query} LIMIT ${LIMITS.platformReadRows + 1}` },
    schema: streamSchema,
  });
  const rows = batches.flatMap((batch) => batch.results ?? []);
  return { rows: rows.slice(0, LIMITS.platformReadRows), capped: rows.length > LIMITS.platformReadRows };
}

async function search(target: GoogleAdsTarget, query: string): Promise<Row[]> {
  const read = await searchCapped(target, query);
  if (read.capped) throw readCapError("Google Ads");
  return read.rows;
}

function during(window: ToolWindow): string {
  return `segments.date BETWEEN '${window.start_date}' AND '${window.end_date}'`;
}

function campaignFilter(campaignId: string | undefined): string {
  if (campaignId === undefined) return "";
  if (!NUMERIC_ID.test(campaignId)) throw new ToolInputError("campaign_id must be a numeric Google Ads campaign id");
  return ` AND campaign.id = ${campaignId}`;
}

function listCampaigns(target: GoogleAdsTarget, campaignId?: string): Promise<Row[]> {
  return search(
    target,
    `SELECT campaign.id, campaign.name, campaign.status, campaign.advertising_channel_type, campaign_budget.amount_micros FROM campaign WHERE campaign.status != 'REMOVED'${campaignFilter(campaignId)}`,
  );
}

function paise(micros: number): number {
  return Math.round(micros / MICROS_PER_PAISE);
}

function sumOf(rows: readonly Row[], pick: (metrics: Row["metrics"]) => number): number {
  return rows.reduce((total, row) => total + pick(row.metrics), 0);
}

export const googleAdsPlatform = definePlatform<GoogleAdsTarget>({
  kind: "google_ads",
  label: "Google Ads",
  connect,
  register: (register) => {
    register("google_ads.campaign_performance", async (target, input) => {
      const [campaigns, metrics] = await Promise.all([
        listCampaigns(target),
        search(
          target,
          `SELECT campaign.id, campaign.name, campaign.status, campaign.advertising_channel_type, campaign_budget.amount_micros, metrics.cost_micros, metrics.impressions, metrics.clicks, metrics.conversions, metrics.conversions_value FROM campaign WHERE ${during(input)}`,
        ),
      ]);
      const totals = byKey(metrics, (row) => row.campaign.id);
      const listed = new Map([...campaigns, ...metrics].map((row) => [row.campaign.id, row]));
      const rows = [...listed.values()]
        .map((row) => {
          const own = totals.get(row.campaign.id) ?? [];
          return {
            campaign_id: row.campaign.id,
            name: row.campaign.name ?? null,
            status: row.campaign.status ?? null,
            channel_type: row.campaign.advertisingChannelType ?? null,
            daily_budget_paise:
              row.campaignBudget?.amountMicros === undefined ? null : paise(row.campaignBudget.amountMicros),
            spend_paise: paise(sumOf(own, (m) => m.costMicros)),
            impressions: sumOf(own, (m) => m.impressions),
            clicks: sumOf(own, (m) => m.clicks),
            conversions: sumOf(own, (m) => m.conversions),
            conversions_value_paise: Math.round(sumOf(own, (m) => m.conversionsValue) * 100),
          };
        })
        .toSorted((a, b) => b.spend_paise - a.spend_paise);
      const page = cappedRows(rows, input.limit);
      return { campaigns: page.rows, total_rows: page.total_rows, truncated: page.truncated };
    });

    register("google_ads.impression_share", async (target, input) => {
      const [campaigns, days] = await Promise.all([
        listCampaigns(target, input.campaign_id),
        search(
          target,
          `SELECT campaign.id, segments.date, metrics.search_budget_lost_impression_share FROM campaign WHERE ${during(input)}${campaignFilter(input.campaign_id)}`,
        ),
      ]);
      const measured = byKey(
        days.filter((row) => row.metrics.searchBudgetLostImpressionShare !== undefined),
        (row) => row.campaign.id,
      );
      const rows = campaigns.map((row) => {
        const own = measured.get(row.campaign.id) ?? [];
        return {
          campaign_id: row.campaign.id,
          name: row.campaign.name ?? null,
          lost_budget: toolRatio(
            sumOf(own, (m) => m.searchBudgetLostImpressionShare ?? 0),
            own.length,
          ),
          days_measured: own.length,
        };
      });
      const page = cappedRows(rows, input.limit);
      return { campaigns: page.rows, total_rows: page.total_rows, truncated: page.truncated };
    });

    register("google_ads.search_terms", async (target, input) => {
      const { rows, capped } = await searchCapped(
        target,
        `SELECT campaign.id, search_term_view.search_term, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions FROM search_term_view WHERE ${during(input)}${campaignFilter(input.campaign_id)} ORDER BY metrics.cost_micros DESC`,
      );
      const terms = [...byKey(rows, (row) => JSON.stringify([row.campaign.id, row.searchTermView?.searchTerm ?? ""]))]
        .map(([, group]) => ({
          campaign_id: group[0]?.campaign.id ?? null,
          search_term: group[0]?.searchTermView?.searchTerm ?? null,
          impressions: sumOf(group, (m) => m.impressions),
          clicks: sumOf(group, (m) => m.clicks),
          spend_paise: paise(sumOf(group, (m) => m.costMicros)),
          conversions: sumOf(group, (m) => m.conversions),
        }))
        .toSorted((a, b) => b.spend_paise - a.spend_paise);
      const page = cappedRows(terms, input.limit);
      return {
        terms: page.rows,
        total_rows: capped ? null : page.total_rows,
        truncated: page.truncated || capped,
        ...(capped ? { total_rows_basis: `the ${LIMITS.platformReadRows} highest-spend rows` } : {}),
      };
    });
  },
});

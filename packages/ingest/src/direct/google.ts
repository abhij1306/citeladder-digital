import { createSign } from "node:crypto";
import { z } from "zod";
import type { AccessOf, SourceBases } from "./access.ts";
import { dayPull, type DayRange } from "./days.ts";
import { callSource, hideSecrets, SourceAccessError, SourceBusyError, type SourceHttp } from "./http.ts";
import type { StreamPull } from "./stream.ts";

const PLATFORM = "Google Ads";
const SCOPE = "https://www.googleapis.com/auth/adwords";
const GOOGLE_AUDIENCE = "https://oauth2.googleapis.com/token";
const MINUTE_MS = 60_000;
const TOKEN_MARGIN_MS = MINUTE_MS;
const ASSERTION_SECONDS = 3_600;
const BUSY_MS = 5 * MINUTE_MS;
const WINDOW_DAYS = 30;
const PERFORMANCE_MAX = "PERFORMANCE_MAX";

const tokenSchema = z.object({ access_token: z.string().min(1), expires_in: z.number().positive().default(3_599) });
const tokenErrorSchema = z.object({ error: z.string(), error_description: z.string().optional() });
const failureSchema = z.object({
  error: z.object({
    code: z.number(),
    message: z.string(),
    status: z.string().optional(),
    details: z
      .array(
        z.looseObject({
          errors: z
            .array(
              z.object({ errorCode: z.record(z.string(), z.string()).default({}), message: z.string().default("") }),
            )
            .optional(),
          retryDelay: z.string().optional(),
        }),
      )
      .default([]),
  }),
});

const PLAIN_REASONS = new Map([
  [
    "CLOUD_PROJECT_NOT_APPROVED_FOR_PRODUCTION",
    "The Google Cloud project only has Test access. Apply for Explorer access on its Google Ads API page",
  ],
  ["USER_PERMISSION_DENIED", "This Google sign-in has no access to the customer ID, or the manager ID is missing"],
  ["CUSTOMER_NOT_FOUND", "Google Ads has no account with this customer ID"],
  ["CUSTOMER_NOT_ENABLED", "This Google Ads account is not active yet, or was closed"],
  ["NOT_ADS_USER", "This Google sign-in is not a user of any Google Ads account"],
]);

export type GoogleClient = {
  readonly search: <T>(request: {
    readonly query: string;
    readonly pageToken: string | null;
    readonly row: z.ZodType<T>;
  }) => Promise<{ readonly rows: readonly T[]; readonly next: string | null }>;
};

const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");

export function serviceAccountAssertion(
  login: { readonly email: string; readonly privateKey: string },
  now: Date,
): string {
  const issued = Math.floor(now.getTime() / 1_000);
  const unsigned = [
    encode({ alg: "RS256", typ: "JWT" }),
    encode({ iss: login.email, scope: SCOPE, aud: GOOGLE_AUDIENCE, iat: issued, exp: issued + ASSERTION_SECONDS }),
  ].join(".");
  try {
    return `${unsigned}.${createSign("RSA-SHA256").update(unsigned).sign(login.privateKey, "base64url")}`;
  } catch {
    throw new SourceAccessError("The private key in the service account file cannot be read");
  }
}

function grantOf(login: AccessOf<"google_ads">["login"]): URLSearchParams {
  if (login.kind === "service_account") {
    return new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: serviceAccountAssertion(login, new Date()),
    });
  }
  return new URLSearchParams({
    grant_type: "refresh_token",
    client_id: login.clientId,
    client_secret: login.clientSecret,
    refresh_token: login.refreshToken,
  });
}

function delayMs(details: readonly { readonly retryDelay?: string | undefined }[]): number {
  const seconds = Math.max(0, ...details.map((detail) => Number.parseFloat(detail.retryDelay ?? "0") || 0));
  return Math.max(BUSY_MS, seconds * 1_000);
}

export function googleClient(
  access: AccessOf<"google_ads">,
  deps: { readonly http: SourceHttp; readonly bases: SourceBases },
): GoogleClient {
  const { login } = access;
  const secrets = login.kind === "oauth" ? [login.clientSecret, login.refreshToken] : [login.privateKey];
  let cached: { readonly token: string; readonly until: number } | null = null;

  const accessToken = async (): Promise<string> => {
    if (cached !== null && cached.until > Date.now()) return cached.token;
    const { status, json } = await callSource(deps.http, {
      platform: PLATFORM,
      url: deps.bases.googleToken,
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: grantOf(login).toString(),
      secrets,
    });
    const token = tokenSchema.safeParse(json);
    if (token.success) {
      cached = { token: token.data.access_token, until: Date.now() + token.data.expires_in * 1_000 - TOKEN_MARGIN_MS };
      return cached.token;
    }
    if (status >= 500) throw new Error(`Google sign-in answered ${status}`);
    const refused = tokenErrorSchema.safeParse(json).data;
    const reason = refused?.error_description ?? refused?.error ?? `answered ${status}`;
    throw new SourceAccessError(hideSecrets(`Google refused the sign-in: ${reason}`, secrets));
  };

  return {
    search: async ({ query, pageToken, row }) => {
      const token = await accessToken();
      const answer = await callSource(deps.http, {
        platform: PLATFORM,
        url: `${deps.bases.googleAds}/customers/${access.customerId}/googleAds:search`,
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
          ...(access.managerId === null ? {} : { "login-customer-id": access.managerId }),
        },
        body: JSON.stringify({ query, ...(pageToken === null ? {} : { pageToken }) }),
        secrets: [...secrets, token],
      });
      const failed = failureSchema.safeParse(answer.json);
      if (!failed.success) {
        if (answer.status !== 200) throw new Error(`Google Ads answered ${answer.status}`);
        const page = z
          .object({ results: z.array(row).default([]), nextPageToken: z.string().optional() })
          .parse(answer.json);
        return { rows: page.results, next: page.nextPageToken === "" ? null : (page.nextPageToken ?? null) };
      }
      const { error } = failed.data;
      const errors = error.details.flatMap((detail) => detail.errors ?? []);
      const codes = errors.flatMap((entry) => Object.values(entry.errorCode));
      if (error.status === "RESOURCE_EXHAUSTED") {
        throw new SourceBusyError("Google Ads is limiting requests", delayMs(error.details));
      }
      const reason = hideSecrets(errors.find((entry) => entry.message !== "")?.message ?? error.message, [
        ...secrets,
        token,
      ]);
      const plain = codes.map((code) => PLAIN_REASONS.get(code)).find((text) => text !== undefined);
      if (plain !== undefined) throw new SourceAccessError(plain);
      if (error.code === 401 || error.code === 403) throw new SourceAccessError(`Google Ads refused access: ${reason}`);
      throw new Error(`Google Ads refused the request: ${reason}`);
    },
  };
}

const id = z.union([z.string(), z.number()]).transform(String);
const int64 = z.union([z.string().regex(/^\d+$/), z.number()]).transform(Number);
const decimal = z.number().nonnegative().default(0);
const campaign = z.object({
  id,
  name: z.string(),
  status: z.string().default("UNKNOWN"),
  advertisingChannelType: z.string().nullable().default(null),
  finalUrlSuffix: z.string().nullable().default(null),
});
const metrics = {
  costMicros: int64.default(0),
  impressions: int64.default(0),
  clicks: int64.default(0),
  conversions: decimal,
  conversionsValue: decimal,
};
const day = z.object({ date: z.iso.date() });

const campaignRow = z.object({
  campaign,
  campaignBudget: z
    .object({ amountMicros: int64.nullable().default(null) })
    .nullable()
    .default(null),
  segments: day,
  metrics: z.object({ ...metrics, searchBudgetLostImpressionShare: z.number().nullable().default(null) }),
});
const adRow = z.object({
  campaign: z.object({ id }),
  adGroup: z.object({ id }),
  adGroupAd: z.object({ ad: z.object({ id, name: z.string().nullable().default(null) }) }),
  segments: day,
  metrics: z.object(metrics),
});

const METRIC_FIELDS =
  "metrics.cost_micros, metrics.impressions, metrics.clicks, metrics.conversions, metrics.conversions_value";
const during = (window: DayRange) => `segments.date BETWEEN '${window.since}' AND '${window.until}'`;

function adDay(input: {
  readonly campaignId: string;
  readonly adId: string;
  readonly name: string | null;
  readonly date: string;
  readonly metrics: z.infer<typeof adRow>["metrics"];
}) {
  return {
    key: `${input.adId}|${input.date}`,
    data: {
      "campaign.id": input.campaignId,
      "ad_group_ad.ad.id": input.adId,
      "ad_group_ad.ad.name": input.name,
      "segments.date": input.date,
      "metrics.cost_micros": input.metrics.costMicros,
      "metrics.impressions": input.metrics.impressions,
      "metrics.clicks": input.metrics.clicks,
      "metrics.conversions": input.metrics.conversions,
      "metrics.conversions_value": input.metrics.conversionsValue,
    },
  };
}

function campaignDay(row: z.infer<typeof campaignRow>) {
  return {
    key: `${row.campaign.id}|${row.segments.date}`,
    data: {
      "campaign.id": row.campaign.id,
      "campaign.name": row.campaign.name,
      "campaign.status": row.campaign.status,
      "campaign.advertising_channel_type": row.campaign.advertisingChannelType,
      "campaign.final_url_suffix": row.campaign.finalUrlSuffix,
      "campaign_budget.amount_micros": row.campaignBudget?.amountMicros ?? null,
      "segments.date": row.segments.date,
      "metrics.search_budget_lost_impression_share": row.metrics.searchBudgetLostImpressionShare,
    },
  };
}

export function googleStreams(client: GoogleClient, input: { readonly today: string }): readonly StreamPull[] {
  return [
    dayPull({
      name: "campaign",
      today: input.today,
      step: WINDOW_DAYS,
      read: async (window, next) => {
        const page = await client.search({
          query: `SELECT campaign.id, campaign.name, campaign.status, campaign.advertising_channel_type, campaign.final_url_suffix, campaign_budget.amount_micros, segments.date, metrics.search_budget_lost_impression_share, ${METRIC_FIELDS} FROM campaign WHERE ${during(window)}`,
          pageToken: next,
          row: campaignRow,
        });
        const wholeCampaign = page.rows.filter((row) => row.campaign.advertisingChannelType === PERFORMANCE_MAX);
        return {
          next: page.next,
          pulled: [
            { stream: "campaign", records: page.rows.map(campaignDay) },
            {
              stream: "ad_group_ad",
              records: wholeCampaign.map((row) =>
                adDay({
                  campaignId: row.campaign.id,
                  adId: row.campaign.id,
                  name: row.campaign.name,
                  date: row.segments.date,
                  metrics: row.metrics,
                }),
              ),
            },
          ],
        };
      },
    }),
    dayPull({
      name: "ad_group_ad",
      today: input.today,
      step: WINDOW_DAYS,
      read: async (window, next) => {
        const page = await client.search({
          query: `SELECT campaign.id, ad_group.id, ad_group_ad.ad.id, ad_group_ad.ad.name, segments.date, ${METRIC_FIELDS} FROM ad_group_ad WHERE ${during(window)} AND campaign.advertising_channel_type != 'PERFORMANCE_MAX'`,
          pageToken: next,
          row: adRow,
        });
        return {
          next: page.next,
          pulled: [
            {
              stream: "ad_group_ad",
              records: page.rows.map((row) =>
                adDay({
                  campaignId: row.campaign.id,
                  adId: row.adGroupAd.ad.id,
                  name: row.adGroupAd.ad.name,
                  date: row.segments.date,
                  metrics: row.metrics,
                }),
              ),
            },
          ],
        };
      },
    }),
  ];
}

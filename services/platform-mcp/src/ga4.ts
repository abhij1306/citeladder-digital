import { blankToNull, engineHttp, parseBaseUrl, requestJson, type EngineHttp } from "@citeladder/adapters/kit";
import { clientEnvName, type ToolWindow } from "@citeladder/core";
import { z } from "zod";
import { DEFAULT_GOOGLE_TOKEN_URL } from "./google-oauth.ts";
import { definePlatform, requireSettings, type ConnectContext } from "./host.ts";
import type { Settings } from "./settings.ts";

export const DEFAULT_GA4_API_BASE = "https://analyticsdata.googleapis.com/v1beta";

export type Ga4Target = { readonly propertyId: string; readonly http: () => Promise<EngineHttp> };

const reportSchema = z.object({
  rowCount: z.number().int().nonnegative().optional(),
  rows: z
    .array(
      z.object({
        dimensionValues: z.array(z.object({ value: z.string() })),
        metricValues: z.array(z.object({ value: z.string().transform(Number) })),
      }),
    )
    .default([]),
});

function connect(env: Settings, context: ConnectContext) {
  const property = clientEnvName({ prefix: "GA4_PROPERTY_ID", clientSlug: context.clientId });
  const refresh = clientEnvName({ prefix: "GA4_REFRESH_TOKEN", clientSlug: context.clientId });
  const settings = requireSettings(
    {
      GA4_CLIENT_ID: env["GA4_CLIENT_ID"],
      GA4_CLIENT_SECRET: env["GA4_CLIENT_SECRET"],
      [property]: env[property]?.replace(/^properties\//, ""),
      [refresh]: env[refresh],
    },
    [property],
  );
  if (settings.missing.length > 0) return { kind: "not_connected" as const, missing: settings.missing };
  const baseUrl = parseBaseUrl("GA4_API_BASE", blankToNull(env["GA4_API_BASE"]) ?? DEFAULT_GA4_API_BASE);
  const grant = {
    kind: "refresh_token" as const,
    tokenUrl: blankToNull(env["GOOGLE_OAUTH_TOKEN_URL"]) ?? DEFAULT_GOOGLE_TOKEN_URL,
    clientId: settings.value("GA4_CLIENT_ID"),
    clientSecret: settings.value("GA4_CLIENT_SECRET"),
    refreshToken: settings.value(refresh),
  };
  const http = async () =>
    engineHttp(
      {
        engine: "ga4",
        baseUrl,
        headers: { authorization: `Bearer ${await context.tokens.accessToken(grant, context.http)}` },
      },
      context.http,
    );
  const propertyId = settings.value(property);
  return { kind: "connected" as const, target: { propertyId, http } };
}

async function report(
  target: Ga4Target,
  input: { readonly window: ToolWindow; readonly limit: number; readonly dimensions: readonly string[] },
) {
  const response = await requestJson(await target.http(), {
    method: "POST",
    path: `/properties/${target.propertyId}:runReport`,
    body: {
      dateRanges: [{ startDate: input.window.start_date, endDate: input.window.end_date }],
      dimensions: input.dimensions.map((name) => ({ name })),
      metrics: [{ name: "sessions" }, { name: "ecommercePurchases" }],
      orderBys: [{ metric: { metricName: "sessions" }, desc: true }],
      limit: input.limit,
    },
    schema: reportSchema,
  });
  const rows = response.rows
    .map((row) => ({
      keys: row.dimensionValues.map((entry) => entry.value),
      sessions: row.metricValues[0]?.value ?? 0,
      ecommerce_purchases: row.metricValues[1]?.value ?? 0,
    }))
    .toSorted((a, b) => b.sessions - a.sessions);
  const total = response.rowCount ?? rows.length;
  return { rows, total_rows: total, truncated: total > input.limit };
}

export const ga4Platform = definePlatform<Ga4Target>({
  kind: "ga4",
  label: "GA4",
  connect,
  register: (register) => {
    register("ga4.sessions_by_source", async (target, input) => {
      const read = await report(target, {
        window: input,
        limit: input.limit,
        dimensions: ["sessionSource", "sessionMedium"],
      });
      const sources = read.rows.slice(0, input.limit).map(({ keys, ...metrics }) => ({
        source: keys[0] ?? null,
        medium: keys[1] ?? null,
        ...metrics,
      }));
      return { sources, total_rows: read.total_rows, truncated: read.truncated };
    });

    register("ga4.landing_pages", async (target, input) => {
      const read = await report(target, { window: input, limit: input.limit, dimensions: ["landingPage"] });
      const pages = read.rows
        .slice(0, input.limit)
        .map(({ keys, ...metrics }) => ({ landing_page: keys[0] ?? null, ...metrics }));
      return { landing_pages: pages, total_rows: read.total_rows, truncated: read.truncated };
    });
  },
});

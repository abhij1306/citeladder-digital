import { blankToNull, engineHttp, parseBaseUrl, requestJson, type EngineHttp } from "@citeladder/adapters/kit";
import { cappedRows, LIMITS, type ToolWindow } from "@citeladder/core";
import { z } from "zod";
import { DEFAULT_GOOGLE_TOKEN_URL } from "./google-oauth.ts";
import { definePlatform, requireSettings, type ConnectContext } from "./host.ts";
import type { Settings } from "./settings.ts";

export const DEFAULT_GA4_API_BASE = "https://analyticsdata.googleapis.com/v1beta";

export type Ga4Target = { readonly propertyId: string; readonly http: () => Promise<EngineHttp> };

const reportSchema = z.object({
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
  const suffix = context.clientId.toUpperCase();
  const property = `GA4_PROPERTY_ID_${suffix}`;
  const refresh = `GA4_REFRESH_TOKEN_${suffix}`;
  const settings = requireSettings({
    GA4_CLIENT_ID: env["GA4_CLIENT_ID"],
    GA4_CLIENT_SECRET: env["GA4_CLIENT_SECRET"],
    [property]: env[property],
    [refresh]: env[refresh],
  });
  if (settings.missing.length > 0) return { kind: "not_connected" as const, missing: settings.missing };
  const baseUrl = parseBaseUrl("GA4_API_BASE", blankToNull(env["GA4_API_BASE"]) ?? DEFAULT_GA4_API_BASE);
  const grant = {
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
  const propertyId = settings.value(property).replace(/^properties\//, "");
  return { kind: "connected" as const, target: { propertyId, http } };
}

async function report(
  target: Ga4Target,
  input: { readonly window: ToolWindow; readonly dimensions: readonly string[] },
) {
  const response = await requestJson(await target.http(), {
    method: "POST",
    path: `/properties/${target.propertyId}:runReport`,
    body: {
      dateRanges: [{ startDate: input.window.start_date, endDate: input.window.end_date }],
      dimensions: input.dimensions.map((name) => ({ name })),
      metrics: [{ name: "sessions" }, { name: "ecommercePurchases" }],
      limit: LIMITS.platformReadRows,
    },
    schema: reportSchema,
  });
  return response.rows
    .map((row) => ({
      keys: row.dimensionValues.map((entry) => entry.value),
      sessions: row.metricValues[0]?.value ?? 0,
      ecommerce_purchases: row.metricValues[1]?.value ?? 0,
    }))
    .toSorted((a, b) => b.sessions - a.sessions);
}

export const ga4Platform = definePlatform<Ga4Target>({
  kind: "ga4",
  label: "GA4",
  connect,
  register: (register) => {
    register("ga4.sessions_by_source", async (target, input) => {
      const rows = await report(target, { window: input, dimensions: ["sessionSource", "sessionMedium"] });
      const page = cappedRows(
        rows.map(({ keys, ...metrics }) => ({ source: keys[0] ?? null, medium: keys[1] ?? null, ...metrics })),
        input.limit,
      );
      return { sources: page.rows, total_rows: page.total_rows, truncated: page.truncated };
    });

    register("ga4.landing_pages", async (target, input) => {
      const rows = await report(target, { window: input, dimensions: ["landingPage"] });
      const page = cappedRows(
        rows.map(({ keys, ...metrics }) => ({ landing_page: keys[0] ?? null, ...metrics })),
        input.limit,
      );
      return { landing_pages: page.rows, total_rows: page.total_rows, truncated: page.truncated };
    });
  },
});

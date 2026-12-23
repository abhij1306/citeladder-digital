import {
  ALL_SESSIONS,
  clientEnvName,
  landingPath,
  LIMITS,
  OTHER_PAGES,
  TRACKED_EVENTS,
  type LandingDevice,
  type LandingEvent,
} from "@citeladder/core";
import { z } from "zod";
import { DEFAULT_GOOGLE_TOKEN_URL, type GoogleTokens } from "../google-oauth/index.ts";
import {
  blankToNull,
  engineHttp,
  parseBaseUrl,
  requestJson,
  type EngineHttp,
  type HttpSettings,
} from "../kit/index.ts";

export const DEFAULT_GA4_API_BASE = "https://analyticsdata.googleapis.com/v1beta";
const PROPERTY_ID = /^\d{1,20}$/;

export type Ga4Target = { readonly propertyId: string; readonly http: () => Promise<EngineHttp> };
export type Ga4Access =
  | { readonly kind: "connected"; readonly target: Ga4Target }
  | { readonly kind: "not_connected"; readonly missing: readonly string[] };

export function ga4FromEnv(
  env: Readonly<Record<string, string | undefined>>,
  context: { readonly clientId: string; readonly http: HttpSettings; readonly tokens: GoogleTokens },
): Ga4Access {
  const named = (prefix: string) => clientEnvName({ prefix, clientSlug: context.clientId });
  const property = named("GA4_PROPERTY_ID");
  const refresh = named("GA4_REFRESH_TOKEN");
  const value = (name: string) => blankToNull(env[name]) ?? "";
  const propertyId = value(property).replace(/^properties\//, "");
  const missing = ["GA4_CLIENT_ID", "GA4_CLIENT_SECRET", refresh].filter((name) => value(name) === "");
  if (!PROPERTY_ID.test(propertyId)) missing.push(property);
  if (missing.length > 0) return { kind: "not_connected", missing };
  const baseUrl = parseBaseUrl("GA4_API_BASE", blankToNull(env["GA4_API_BASE"]) ?? DEFAULT_GA4_API_BASE);
  const grant = {
    kind: "refresh_token" as const,
    tokenUrl: blankToNull(env["GOOGLE_OAUTH_TOKEN_URL"]) ?? DEFAULT_GOOGLE_TOKEN_URL,
    clientId: value("GA4_CLIENT_ID"),
    clientSecret: value("GA4_CLIENT_SECRET"),
    refreshToken: value(refresh),
  };
  const http = async () => {
    const token = await context.tokens.accessToken(grant, context.http);
    return engineHttp({ engine: "ga4", baseUrl, headers: { authorization: `Bearer ${token}` } }, context.http);
  };
  return { kind: "connected", target: { propertyId, http } };
}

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
  metadata: z.object({ timeZone: z.string().optional() }).optional(),
});

export type DateWindow = { readonly start_date: string; readonly end_date: string };

export type ReportRequest = {
  readonly window: DateWindow;
  readonly dimensions: readonly string[];
  readonly metrics: readonly string[];
  readonly limit: number;
  readonly offset?: number;
  readonly events?: readonly string[];
};

export async function runReport(target: Ga4Target, input: ReportRequest) {
  const response = await requestJson(await target.http(), {
    method: "POST",
    path: `/properties/${target.propertyId}:runReport`,
    body: {
      dateRanges: [{ startDate: input.window.start_date, endDate: input.window.end_date }],
      dimensions: input.dimensions.map((name) => ({ name })),
      metrics: input.metrics.map((name) => ({ name })),
      orderBys: [
        { metric: { metricName: "sessions" }, desc: true },
        ...(input.offset === undefined
          ? []
          : input.dimensions.map((dimensionName) => ({ dimension: { dimensionName } }))),
      ],
      limit: input.limit,
      ...(input.offset === undefined ? {} : { offset: input.offset }),
      ...(input.events === undefined
        ? {}
        : { dimensionFilter: { filter: { fieldName: "eventName", inListFilter: { values: input.events } } } }),
    },
    schema: reportSchema,
  });
  const rows = response.rows.map((row) => ({
    keys: row.dimensionValues.map((entry) => entry.value),
    values: row.metricValues.map((entry) => entry.value),
  }));
  return { rows, total: response.rowCount ?? rows.length, timeZone: response.metadata?.timeZone ?? null };
}

export type LandingRow = {
  readonly date: string;
  readonly landingPage: string;
  readonly device: LandingDevice;
  readonly event: LandingEvent;
  readonly sessions: number;
};

export type LandingRows = {
  readonly kind: "rows";
  readonly rows: readonly LandingRow[];
  readonly timeZone: string | null;
};
export type LandingRead = LandingRows | { readonly kind: "too_large" };

const eventSchema = z.enum(TRACKED_EVENTS);
const deviceSchema = z.enum(["mobile", "desktop", "tablet"]);
const compactDate = z
  .string()
  .regex(/^\d{8}$/)
  .transform((text) => `${text.slice(0, 4)}-${text.slice(4, 6)}-${text.slice(6)}`);

function deviceOf(value: string): LandingDevice {
  const known = deviceSchema.safeParse(value);
  return known.success ? known.data : "other";
}

type Scope = "pages" | "totals";
type Counted = "sessions" | "events";

function dimensionsFor(scope: Scope, counted: Counted): string[] {
  return [
    "date",
    "deviceCategory",
    ...(counted === "events" ? ["eventName"] : []),
    ...(scope === "pages" ? ["landingPage"] : []),
  ];
}

async function readAll(
  target: Ga4Target,
  input: { readonly window: DateWindow; readonly scope: Scope; readonly counted: Counted },
): Promise<LandingRead> {
  const dimensions = dimensionsFor(input.scope, input.counted);
  const merged = new Map<string, LandingRow>();
  const next = async (offset: number): Promise<LandingRead> => {
    const page = await runReport(target, {
      window: input.window,
      dimensions,
      metrics: ["sessions"],
      limit: LIMITS.ga4PageRows,
      offset,
      ...(input.counted === "events" ? { events: TRACKED_EVENTS } : {}),
    });
    if (page.total > LIMITS.ga4PullRows) return { kind: "too_large" };
    for (const entry of page.rows) {
      const cell = (name: string) => entry.keys[dimensions.indexOf(name)] ?? "";
      const row: LandingRow = {
        date: compactDate.parse(cell("date")),
        device: deviceOf(cell("deviceCategory")),
        event: input.counted === "events" ? eventSchema.parse(cell("eventName")) : ALL_SESSIONS,
        landingPage: input.scope === "pages" ? landingPath(cell("landingPage")) : OTHER_PAGES,
        sessions: z.number().int().nonnegative().parse(entry.values[0]),
      };
      const key = JSON.stringify([row.date, row.device, row.event, row.landingPage]);
      merged.set(key, { ...row, sessions: row.sessions + (merged.get(key)?.sessions ?? 0) });
    }
    const read = offset + page.rows.length;
    if (read >= page.total) return { kind: "rows", rows: [...merged.values()], timeZone: page.timeZone };
    if (page.rows.length === 0) throw new Error(`GA4 returned ${read} of ${page.total} rows`);
    return next(read);
  };
  return next(0);
}

async function readBoth(target: Ga4Target, window: DateWindow, scope: Scope): Promise<LandingRead> {
  const [sessions, events] = await Promise.all([
    readAll(target, { window, scope, counted: "sessions" }),
    readAll(target, { window, scope, counted: "events" }),
  ]);
  if (sessions.kind === "too_large" || events.kind === "too_large") return { kind: "too_large" };
  return { kind: "rows", rows: [...sessions.rows, ...events.rows], timeZone: sessions.timeZone };
}

export function landingPageEvents(target: Ga4Target, window: DateWindow): Promise<LandingRead> {
  return readBoth(target, window, "pages");
}

export function landingDayTotals(target: Ga4Target, date: string): Promise<LandingRead> {
  return readBoth(target, { start_date: date, end_date: date }, "totals");
}

import {
  COMPETITOR_AD_PLATFORMS,
  LIMITS,
  localDate,
  type CompetitorAdPlatform,
  type PulledCompetitorAd,
} from "@citeladder/core";
import { z } from "zod";
import {
  blankToNull,
  engineHttp,
  parseBaseUrl,
  requestJson,
  type EngineHttp,
  type HttpSettings,
} from "../kit/index.ts";
import { disabledSource, type CompetitorRef, type PullResult, type PullSource, type PullWindow } from "./source.ts";

export const META_AD_LIBRARY_FIELDS = [
  "id",
  "page_id",
  "page_name",
  "ad_creation_time",
  "ad_delivery_start_time",
  "ad_delivery_stop_time",
  "ad_creative_bodies",
  "ad_snapshot_url",
  "publisher_platforms",
] as const;

export const NO_AD_LIBRARY_TOKEN =
  "Meta Ad Library is off: set META_AD_LIBRARY_TOKEN (an identity-verified Meta app token) and META_GRAPH_BASE_URL";
export const NO_PAGE_ID = "Competitor has no Facebook page id";

const PAGE_SIZE = 500;
const numericId = z.string().regex(/^\d{1,30}$/);
const metaTime = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:[+-]\d{4}|Z)?)?$/)
  .transform((text) =>
    text.length === 10 ? new Date(`${text}T00:00:00Z`) : new Date(text.replace(/([+-]\d{2})(\d{2})$/, "$1:$2")),
  );

const archivedAdSchema = z.object({
  id: numericId,
  page_id: numericId,
  ad_delivery_start_time: metaTime,
  ad_delivery_stop_time: metaTime.optional(),
  ad_creative_bodies: z.array(z.string()).optional(),
  publisher_platforms: z.array(z.string()).optional(),
});

const pageSchema = z.object({
  data: z.array(archivedAdSchema),
  paging: z.object({ cursors: z.object({ after: z.string() }).optional(), next: z.string().optional() }).optional(),
});

type ArchivedAd = z.infer<typeof archivedAdSchema>;

const countriesSchema = z
  .string()
  .transform((text) => text.split(",").map((country) => country.trim().toUpperCase()))
  .pipe(z.array(z.string().regex(/^(?:[A-Z]{2}|ALL)$/)).min(1));

export type MetaAdLibraryConfig = { readonly http: EngineHttp; readonly countries: readonly string[] };

export function metaAdLibraryConfigFromEnv(env: NodeJS.ProcessEnv, settings: HttpSettings): MetaAdLibraryConfig | null {
  const baseUrl = blankToNull(env["META_GRAPH_BASE_URL"]);
  const token = blankToNull(env["META_AD_LIBRARY_TOKEN"]);
  if (baseUrl === null || token === null) return null;
  const http = engineHttp(
    {
      engine: "meta_ads",
      baseUrl: parseBaseUrl("META_GRAPH_BASE_URL", baseUrl),
      headers: { authorization: `Bearer ${token}` },
    },
    settings,
  );
  return { http, countries: countriesSchema.parse(blankToNull(env["META_AD_LIBRARY_COUNTRIES"]) ?? "ALL") };
}

function platformOf(ad: ArchivedAd): CompetitorAdPlatform {
  const first = ad.publisher_platforms?.[0]?.toLowerCase() ?? "other";
  return COMPETITOR_AD_PLATFORMS.find((platform) => platform === first) ?? "other";
}

function copyOf(ad: ArchivedAd): string | null {
  const body = ad.ad_creative_bodies?.find((text) => text.trim() !== "")?.trim();
  return body ?? null;
}

function laterDay(left: string, right: string): string {
  if (left < right) return right;
  return left;
}

export function toPulledAd(ad: ArchivedAd, window: PullWindow): PulledCompetitorAd {
  const stop = ad.ad_delivery_stop_time;
  const running = stop === undefined || stop > window.now;
  const copy = copyOf(ad);
  const startDate = localDate(ad.ad_delivery_start_time, window.timeZone);
  const seen = localDate(running ? window.now : stop, window.timeZone);
  return {
    externalRef: ad.id,
    platform: platformOf(ad),
    startDate,
    lastSeenActive: laterDay(seen, startDate),
    status: running ? "running" : "stopped",
    copyText: copy !== null && Buffer.byteLength(copy) <= LIMITS.competitorAdCopyBytes ? copy : null,
  };
}

export async function pullMetaAdLibrary(
  cfg: MetaAdLibraryConfig,
  input: { readonly pageId: string; readonly window: PullWindow },
): Promise<PullResult> {
  const query = [
    ["ad_reached_countries", JSON.stringify(cfg.countries)],
    ["ad_type", "ALL"],
    ["ad_active_status", "ALL"],
    ["search_page_ids", JSON.stringify([input.pageId])],
    ["ad_delivery_date_min", input.window.since],
    ["fields", META_AD_LIBRARY_FIELDS.join(",")],
    ["limit", String(PAGE_SIZE)],
  ] as const;
  const collected: ArchivedAd[] = [];
  const page = async (after: string | null, count: number): Promise<void> => {
    const response = await requestJson(cfg.http, {
      method: "GET",
      path: "/ads_archive",
      query: [...query, ...(after === null ? [] : [["after", after] as const])],
      schema: pageSchema,
    });
    collected.push(
      ...response.data.filter((ad) => ad.page_id === input.pageId && ad.ad_delivery_start_time <= input.window.now),
    );
    if (response.paging?.next === undefined) return;
    const next = response.paging.cursors?.after;
    if (next === undefined) throw new Error(`ads_archive for page ${input.pageId} sent a next page without a cursor`);
    if (count >= LIMITS.competitorAdPullPages)
      throw new Error(`ads_archive for page ${input.pageId} has more pages than the adapter reads`);
    await page(next, count + 1);
  };
  await page(null, 1);
  const ads = collected.map((ad) => toPulledAd(ad, input.window));
  const withCopy = collected.filter((ad) => copyOf(ad) !== null).length;
  return { kind: "pulled", ads, copyDropped: withCopy - ads.filter((ad) => ad.copyText !== null).length };
}

export function metaAdLibrarySource(cfg: MetaAdLibraryConfig | null): PullSource {
  if (cfg === null) return disabledSource("meta_api", NO_AD_LIBRARY_TOKEN);
  return {
    kind: "meta_api",
    state: { kind: "enabled" },
    pull: (competitor: CompetitorRef, window: PullWindow) =>
      competitor.fbPageId === null
        ? Promise.resolve({ kind: "skipped", reason: NO_PAGE_ID })
        : pullMetaAdLibrary(cfg, { pageId: competitor.fbPageId, window }),
  };
}

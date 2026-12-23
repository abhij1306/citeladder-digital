import { LIMITS, localDate, type CompetitorAdFormat, type PulledCompetitorAd } from "@citeladder/core";
import { z } from "zod";
import {
  blankToNull,
  engineHttp,
  parseBaseUrl,
  parseSetting,
  requestJson,
  type EngineHttp,
  type HttpSettings,
} from "../kit/index.ts";
import {
  adPlatformFrom,
  disabledSource,
  laterDay,
  NO_PAGE_ID,
  storableCopy,
  type PullResult,
  type PullSource,
  type PullWindow,
} from "./source.ts";

export const SEARCHAPI_OFF = "SearchApi is turned off: SEARCHAPI_ENABLED is false";
export const NO_SEARCHAPI_KEY = "SearchApi is off: add its key under Admin, Service keys";
export const SEARCHAPI_BASE = "https://www.searchapi.io";
export const DEFAULT_COUNTRY = "IN";

const optionalText = z.string().nullish();
const imageSchema = z.object({ original_image_url: optionalText, resized_image_url: optionalText });
const videoSchema = z.object({ video_preview_image_url: optionalText });
const cardSchema = z.object({
  ...imageSchema.shape,
  ...videoSchema.shape,
  body: z.union([z.string(), z.object({ text: optionalText })]).nullish(),
  link_url: optionalText,
});

const adSchema = z.object({
  ad_archive_id: z.string().regex(/^\d{1,30}$/),
  page_id: optionalText,
  is_active: z.boolean().nullish(),
  start_date: z.iso.datetime({ offset: true }).nullish(),
  publisher_platform: z.array(z.string()).nullish(),
  snapshot: z.object({
    page_id: optionalText,
    body: z.object({ text: optionalText }).nullish(),
    display_format: optionalText,
    link_url: optionalText,
    cards: z.array(cardSchema).nullish(),
    images: z.array(imageSchema).nullish(),
    videos: z.array(videoSchema).nullish(),
  }),
});
type SearchApiAd = z.infer<typeof adSchema>;

const pagination = z.object({ next_page_token: optionalText }).nullish();
const firstPageSchema = z.object({
  search_information: z.object({ total_results: z.number().int().nonnegative() }),
  ads: z.array(adSchema).default([]),
  pagination,
});
const nextPageSchema = z.object({ ads: z.array(adSchema).optional(), pagination });

export type SearchApiConfig = { readonly http: EngineHttp; readonly country: string };

export function searchApiConfigFromEnv(
  env: NodeJS.ProcessEnv,
  settings: HttpSettings,
): SearchApiConfig | { readonly off: string } {
  const enabled = parseSetting("SEARCHAPI_ENABLED", {
    schema: z.enum(["true", "false"]),
    value: blankToNull(env["SEARCHAPI_ENABLED"])?.toLowerCase() ?? "true",
  });
  if (enabled === "false") return { off: SEARCHAPI_OFF };
  const key = blankToNull(env["SEARCHAPI_API_KEY"]);
  if (key === null) return { off: NO_SEARCHAPI_KEY };
  const http = engineHttp(
    {
      engine: "meta_ads",
      baseUrl: parseBaseUrl("SEARCHAPI_API_BASE", blankToNull(env["SEARCHAPI_API_BASE"]) ?? SEARCHAPI_BASE),
      headers: { authorization: `Bearer ${key}` },
    },
    settings,
  );
  const country = parseSetting("SEARCHAPI_COUNTRY", {
    schema: z.string().regex(/^(?:[A-Z]{2}|ALL)$/),
    value: blankToNull(env["SEARCHAPI_COUNTRY"])?.toUpperCase() ?? DEFAULT_COUNTRY,
  });
  return { http, country };
}

const CATALOG_PLACEHOLDER = /\{\{[^{}]*\}\}/;

function copyOf(ad: SearchApiAd): string | null {
  const cards = (ad.snapshot.cards ?? []).map((card) => (typeof card.body === "string" ? card.body : card.body?.text));
  const texts = [ad.snapshot.body?.text, ...cards].flatMap((text) => {
    const trimmed = text?.trim() ?? "";
    return trimmed === "" || CATALOG_PLACEHOLDER.test(trimmed) ? [] : [trimmed];
  });
  return texts[0] ?? null;
}

function webUrl(url: string | null | undefined): string | null {
  const parsed = z.url({ protocol: /^https?$/ }).safeParse(url);
  return parsed.success && Buffer.byteLength(parsed.data) <= LIMITS.externalTextBytes ? parsed.data : null;
}

function landingUrlOf(ad: SearchApiAd): string | null {
  const urls = [ad.snapshot.link_url, ...(ad.snapshot.cards ?? []).map((card) => card.link_url)];
  return urls.map(webUrl).find((url) => url !== null) ?? null;
}

function imageUrlOf(ad: SearchApiAd): string | null {
  const { images, cards, videos } = ad.snapshot;
  const urls = [
    ...[...(images ?? []), ...(cards ?? [])].flatMap((image) => [image.resized_image_url, image.original_image_url]),
    ...[...(videos ?? []), ...(cards ?? [])].map((video) => video.video_preview_image_url),
  ];
  return urls.map(webUrl).find((url) => url !== null) ?? null;
}

function formatOf(ad: SearchApiAd): CompetitorAdFormat | null {
  const { display_format: shown, videos, cards } = ad.snapshot;
  switch (shown?.toUpperCase()) {
    case "VIDEO":
      return "video";
    case "IMAGE":
      return "image";
    case "CAROUSEL":
    case "DPA":
      return "carousel";
    default: {
      const hasVideo =
        (videos ?? []).length > 0 || (cards ?? []).some((card) => (card.video_preview_image_url ?? "") !== "");
      if (hasVideo) return "video";
      return imageUrlOf(ad) === null ? null : "image";
    }
  }
}

function toPulledAd(ad: SearchApiAd, window: PullWindow): PulledCompetitorAd {
  const today = localDate(window.now, window.timeZone);
  const startDate =
    ad.start_date === null || ad.start_date === undefined ? null : localDate(new Date(ad.start_date), window.timeZone);
  return {
    externalRef: ad.ad_archive_id,
    platform: adPlatformFrom(ad.publisher_platform ?? []),
    format: formatOf(ad),
    startDate,
    lastSeenActive: startDate === null ? today : laterDay(today, startDate),
    status: "running",
    copyText: storableCopy(copyOf(ad)),
    landingUrl: landingUrlOf(ad),
    imageUrl: imageUrlOf(ad),
  };
}

function pageIdOf(ad: SearchApiAd): string | null {
  return blankToNull(ad.page_id ?? undefined) ?? blankToNull(ad.snapshot.page_id ?? undefined);
}

type Page = { readonly ads: readonly SearchApiAd[] | undefined; readonly next: string | null };

async function readPage(
  cfg: SearchApiConfig,
  input: { readonly pageId: string; readonly token: string | null },
): Promise<Page> {
  const search = {
    engine: "meta_ad_library",
    page_id: input.pageId,
    country: cfg.country,
    ad_type: "all",
    active_status: "active",
  };
  const path = "/api/v1/search";
  const page =
    input.token === null
      ? await requestJson(cfg.http, { method: "GET", path, query: Object.entries(search), schema: firstPageSchema })
      : await requestJson(cfg.http, {
          method: "POST",
          path,
          body: { ...search, next_page_token: input.token },
          schema: nextPageSchema,
        });
  return { ads: page.ads, next: blankToNull(page.pagination?.next_page_token ?? undefined) };
}

async function pullSearchApi(
  cfg: SearchApiConfig,
  input: { readonly pageId: string; readonly window: PullWindow },
): Promise<PullResult> {
  const collected: SearchApiAd[] = [];
  const read = async (token: string | null, count: number): Promise<PagesRead> => {
    const page = await readPage(cfg, { pageId: input.pageId, token });
    if (page.ads === undefined) return "cut_short";
    collected.push(...page.ads);
    if (page.next === null) return "all";
    return count >= LIMITS.competitorProviderPages ? "cut_short" : read(page.next, count + 1);
  };
  const pages = await read(null, 1);
  const own = collected.filter((ad) => (pageIdOf(ad) ?? input.pageId) === input.pageId);
  const active = own.filter((ad) => ad.is_active !== false);
  const ads = active.map((ad) => toPulledAd(ad, input.window));
  const withCopy = active.filter((ad) => copyOf(ad) !== null).length;
  return {
    kind: "pulled",
    ads,
    copyDropped: withCopy - ads.filter((ad) => ad.copyText !== null).length,
    coverage: pages === "all" ? "every_active_ad" : "partial",
  };
}

type PagesRead = "all" | "cut_short";

export function searchApiSource(cfg: SearchApiConfig | { readonly off: string }): PullSource {
  if ("off" in cfg) return disabledSource("provider", cfg.off);
  return {
    kind: "provider",
    state: { kind: "enabled" },
    pull: (competitor, window) =>
      competitor.fbPageId === null
        ? Promise.resolve({ kind: "skipped", reason: NO_PAGE_ID })
        : pullSearchApi(cfg, { pageId: competitor.fbPageId, window }),
  };
}

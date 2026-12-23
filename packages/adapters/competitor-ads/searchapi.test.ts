import { createLogger, LIMITS } from "@citeladder/core";
import { describe, expect, it } from "vitest";
import { NO_WAIT } from "../kit/testing.ts";
import { competitorAdSourcesFromEnv, PROVIDER_REPLACES_META } from "./index.ts";
import { NO_SEARCHAPI_KEY, SEARCHAPI_OFF } from "./searchapi.ts";
import { NO_PAGE_ID, type CompetitorRef } from "./source.ts";

const RIVAL: CompetitorRef = { id: "rival", name: "Rival Linen Co", fbPageId: "300000000001" };
const WINDOW = { since: "2026-08-01", now: new Date("2026-11-30T06:00:00Z"), timeZone: "Asia/Kolkata" };
const IMAGE = "https://scontent.xx.fbcdn.net/v/ad.jpg?oe=1";

function ad(id: string, over: { readonly snapshot?: object; readonly is_active?: boolean } = {}) {
  return {
    ad_archive_id: id,
    is_active: true,
    page_id: "300000000001",
    gated_type: "ELIGIBLE",
    start_date: "2026-10-01T07:00:00Z",
    end_date: "2026-11-29T07:00:00Z",
    publisher_platform: ["INSTAGRAM", "FACEBOOK"],
    ...over,
    snapshot: {
      page_id: "300000000001",
      body: { text: " Winter quilts, 30% off. " },
      display_format: "IMAGE",
      link_url: "https://rival.example/quilts",
      cards: [],
      images: [{ original_image_url: `${IMAGE}&o=1`, resized_image_url: IMAGE }],
      videos: [],
      ...over.snapshot,
    },
  };
}

function setup(pages: readonly object[], env: NodeJS.ProcessEnv = { SEARCHAPI_API_KEY: "test-key" }) {
  const calls: { readonly url: URL; readonly init: RequestInit | undefined }[] = [];
  const { pulls } = competitorAdSourcesFromEnv(env, {
    fetch: (url, init) => {
      const page = pages[Math.min(calls.length, pages.length - 1)];
      calls.push({ url: new URL(url), init });
      return Promise.resolve(Response.json(page));
    },
    logger: createLogger("searchapi-test", () => undefined),
    retry: NO_WAIT,
  });
  const provider = pulls.find((source) => source.kind === "provider");
  const meta = pulls.find((source) => source.kind === "meta_api");
  if (provider === undefined || meta === undefined) throw new Error("a pull source is missing");
  return { provider, meta, calls };
}

const first = (ads: readonly object[], next?: string) => ({
  search_information: { total_results: ads.length },
  ads,
  ...(next === undefined ? {} : { pagination: { next_page_token: next } }),
});

describe("SearchApi adapter contract (documented meta_ad_library responses)", () => {
  it("is off without a key and leaves Meta's own feed as configured", async () => {
    const { provider, meta, calls } = setup([], {
      META_GRAPH_BASE_URL: "http://mocks.test/meta/v27.0",
      META_AD_LIBRARY_TOKEN: "t",
    });
    expect(provider.state).toEqual({ kind: "disabled", reason: NO_SEARCHAPI_KEY });
    expect(await provider.pull(RIVAL, WINDOW)).toEqual({ kind: "skipped", reason: NO_SEARCHAPI_KEY });
    expect(meta.state).toEqual({ kind: "enabled" });
    expect(calls).toEqual([]);
  });

  it("can be turned off while the key stays stored, which brings Meta's own feed back", () => {
    const { provider, meta } = setup([], {
      SEARCHAPI_API_KEY: "k",
      SEARCHAPI_ENABLED: "false",
      META_GRAPH_BASE_URL: "http://mocks.test/meta/v27.0",
      META_AD_LIBRARY_TOKEN: "t",
    });
    expect(provider.state).toEqual({ kind: "disabled", reason: SEARCHAPI_OFF });
    expect(meta.state).toEqual({ kind: "enabled" });
    expect(() => setup([], { SEARCHAPI_API_KEY: "k", SEARCHAPI_ENABLED: "off" })).toThrow("SEARCHAPI_ENABLED");
  });

  it("does not claim every ad was read when a later page has no ad list", async () => {
    const { provider } = setup([first([ad("1")], "t1"), { error: "try again" }]);
    const result = await provider.pull(RIVAL, WINDOW);
    expect(result).toMatchObject({ kind: "pulled", coverage: "partial", ads: [{ externalRef: "1" }] });
  });

  it("replaces Meta's own feed while it is on, so no ad is counted twice", () => {
    const { meta } = setup([], {
      SEARCHAPI_API_KEY: "k",
      META_GRAPH_BASE_URL: "http://mocks.test/meta/v27.0",
      META_AD_LIBRARY_TOKEN: "t",
    });
    expect(meta.state).toEqual({ kind: "disabled", reason: PROVIDER_REPLACES_META });
  });

  it("asks for the page's active Indian ads with the key in a header only", async () => {
    const { provider, calls } = setup([first([ad("1")])]);
    expect(await provider.pull(RIVAL, WINDOW)).toEqual({
      kind: "pulled",
      copyDropped: 0,
      coverage: "every_active_ad",
      ads: [
        {
          externalRef: "1",
          platform: "instagram",
          format: "image",
          startDate: "2026-10-01",
          lastSeenActive: "2026-11-30",
          status: "running",
          copyText: "Winter quilts, 30% off.",
          landingUrl: "https://rival.example/quilts",
          imageUrl: IMAGE,
        },
      ],
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url.origin).toBe("https://www.searchapi.io");
    expect(Object.fromEntries(calls[0]?.url.searchParams ?? [])).toEqual({
      engine: "meta_ad_library",
      page_id: "300000000001",
      country: "IN",
      ad_type: "all",
      active_status: "active",
    });
    expect(new Headers(calls[0]?.init?.headers).get("authorization")).toBe("Bearer test-key");
  });

  it("sends later page tokens in the body and stops at the page limit as partial coverage", async () => {
    const { provider, calls } = setup([
      first([ad("1")], "t1"),
      { ads: [ad("2")], pagination: { next_page_token: "t2" } },
    ]);
    const result = await provider.pull(RIVAL, WINDOW);
    expect(result).toMatchObject({ kind: "pulled", coverage: "partial" });
    expect(calls).toHaveLength(LIMITS.competitorProviderPages);
    expect(calls[1]?.init?.method).toBe("POST");
    expect(JSON.parse(String(calls[1]?.init?.body))).toMatchObject({ next_page_token: "t1", page_id: "300000000001" });
  });

  it("reads catalogue ads from their cards, and keeps gated ads that carry only copy", async () => {
    const catalogue = ad("1", {
      snapshot: {
        body: { text: "{{product.name}}" },
        display_format: "DPA",
        link_url: null,
        images: [],
        cards: [{ body: "Percale sets", link_url: "https://rival.example/p", original_image_url: IMAGE }],
      },
    });
    const gated = {
      ad_archive_id: "2",
      gated_type: "LOGGED_OUT",
      start_date: "2026-11-01T08:00:00Z",
      snapshot: { body: { text: "Only copy" } },
    };
    const { provider } = setup([first([catalogue, gated])]);
    const result = await provider.pull(RIVAL, WINDOW);
    expect(result.kind === "pulled" ? result.ads : []).toMatchObject([
      { format: "carousel", copyText: "Percale sets", landingUrl: "https://rival.example/p", imageUrl: IMAGE },
      { platform: "other", format: null, copyText: "Only copy", landingUrl: null, imageUrl: null },
    ]);
  });

  it("drops stopped ads and another page's ads", async () => {
    const other = { ...ad("3"), page_id: "999" };
    const { provider } = setup([first([ad("1"), ad("2", { is_active: false }), other])]);
    const result = await provider.pull(RIVAL, WINDOW);
    expect(result.kind === "pulled" ? result.ads.map((row) => row.externalRef) : []).toEqual(["1"]);
  });

  it("treats blank page ids and unusable image links as missing", async () => {
    const images = [
      { resized_image_url: "not a link", original_image_url: "" },
      { resized_image_url: "", original_image_url: IMAGE },
    ];
    const blankPage = { ...ad("1", { snapshot: { images } }), page_id: "" };
    const noImage = ad("2", { snapshot: { display_format: null, images: images.slice(0, 1) } });
    const { provider } = setup([first([blankPage, noImage])]);
    const result = await provider.pull(RIVAL, WINDOW);
    expect(result.kind === "pulled" ? result.ads : []).toMatchObject([
      { externalRef: "1", imageUrl: IMAGE },
      { externalRef: "2", format: null, imageUrl: null },
    ]);
  });

  it("fails instead of reporting no ads when the answer is not a search result", async () => {
    const { provider } = setup([{ error: "something else" }]);
    await expect(provider.pull(RIVAL, WINDOW)).rejects.toThrow();
  });

  it("skips a competitor without a page id and refuses an unusable country", async () => {
    const { provider, calls } = setup([first([])]);
    expect(await provider.pull({ ...RIVAL, fbPageId: null }, WINDOW)).toEqual({ kind: "skipped", reason: NO_PAGE_ID });
    expect(calls).toEqual([]);
    expect(() => setup([], { SEARCHAPI_API_KEY: "k", SEARCHAPI_COUNTRY: "India" })).toThrow("SEARCHAPI_COUNTRY");
  });
});

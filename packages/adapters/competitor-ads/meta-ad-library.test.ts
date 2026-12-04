import { createLogger } from "@citeladder/core";
import { createApp } from "@citeladder/mocks-server";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { NO_WAIT } from "../kit/testing.ts";
import { competitorAdSourcesFromEnv } from "./index.ts";
import { META_AD_LIBRARY_FIELDS, NO_AD_LIBRARY_TOKEN, NO_PAGE_ID } from "./meta-ad-library.ts";
import { LICENSED_PROVIDER_OFF, type CompetitorRef, type PullSource } from "./source.ts";

const ORIGIN = "http://mocks.test";
const NOW = new Date("2026-11-30T06:00:00Z");
const RIVAL: CompetitorRef = { id: "rival", name: "Rival Linen Co", fbPageId: "300000000001" };
const WINDOW = { since: "2026-08-01", now: NOW, timeZone: "Asia/Kolkata" };

function setup(env: NodeJS.ProcessEnv) {
  const app = createApp();
  const requests: URL[] = [];
  const sources = competitorAdSourcesFromEnv(env, {
    fetch: async (url, init) => {
      requests.push(new URL(url));
      return app.request(url, init);
    },
    logger: createLogger("competitor-ads-test", () => undefined),
    retry: NO_WAIT,
  });
  const meta = sources.pulls.find((source): source is PullSource => source.kind === "meta_api");
  if (meta === undefined) throw new Error("no meta_api source");
  return { sources, meta, requests, app };
}

const configured = {
  META_GRAPH_BASE_URL: `${ORIGIN}/meta/v27.0`,
  META_AD_LIBRARY_TOKEN: "test-ad-library-token",
  META_AD_LIBRARY_COUNTRIES: "gb, ie",
};

describe("Meta Ad Library adapter contract (mock ads_archive, Graph v27.0)", () => {
  it("is disabled with a reason and makes no request when no token is set", async () => {
    const { meta, requests } = setup({
      META_GRAPH_BASE_URL: configured.META_GRAPH_BASE_URL,
      META_AD_LIBRARY_TOKEN: " ",
    });
    expect(meta.state).toEqual({ kind: "disabled", reason: NO_AD_LIBRARY_TOKEN });
    expect(await meta.pull(RIVAL, WINDOW)).toEqual({ kind: "skipped", reason: NO_AD_LIBRARY_TOKEN });
    expect(requests).toEqual([]);
  });

  it("reads a competitor page's ads with the real query parameters and field names", async () => {
    const { meta, requests } = setup(configured);
    expect(meta.state).toEqual({ kind: "enabled" });
    const result = await meta.pull(RIVAL, WINDOW);
    expect(result).toEqual({
      kind: "pulled",
      copyDropped: 0,
      ads: [
        {
          externalRef: "780000000001",
          platform: "facebook",
          startDate: "2026-10-01",
          lastSeenActive: "2026-11-30",
          status: "running",
          copyText: "Sleep cooler this winter: breathable percale bed cover sets, rated by 12,000 homes.",
        },
        {
          externalRef: "780000000002",
          platform: "instagram",
          startDate: "2026-09-02",
          lastSeenActive: "2026-09-20",
          status: "stopped",
          copyText: "Festive gifting boxes with hand-block cushion covers.",
        },
      ],
    });
    const [call] = requests;
    expect(call?.pathname).toBe("/meta/v27.0/ads_archive");
    expect(Object.fromEntries(call?.searchParams ?? [])).toEqual({
      ad_reached_countries: '["GB","IE"]',
      ad_type: "ALL",
      ad_active_status: "ALL",
      search_page_ids: '["300000000001"]',
      ad_delivery_date_min: "2026-08-01",
      fields: META_AD_LIBRARY_FIELDS.join(","),
      limit: "500",
    });
  });

  it("returns nothing for ads that reached only India, as the real API does", async () => {
    const { meta } = setup({ ...configured, META_AD_LIBRARY_COUNTRIES: "IN" });
    const result = await meta.pull(RIVAL, WINDOW);
    expect(result.kind === "pulled" ? result.ads.map((ad) => ad.externalRef) : []).toEqual(["780000000003"]);
    const eu = await setup({ ...configured, META_AD_LIBRARY_COUNTRIES: "DE" }).meta.pull(RIVAL, WINDOW);
    expect(eu).toEqual({ kind: "pulled", ads: [], copyDropped: 0 });
  });

  it("still returns ads that started before the window but delivered inside it", async () => {
    const { meta } = setup(configured);
    const result = await meta.pull(RIVAL, { ...WINDOW, since: "2026-11-01" });
    expect(result.kind === "pulled" ? result.ads.map((ad) => ad.externalRef) : []).toEqual(["780000000001"]);
  });

  it("skips a competitor without a Facebook page id", async () => {
    const { meta, requests } = setup(configured);
    expect(await meta.pull({ ...RIVAL, fbPageId: null }, WINDOW)).toEqual({ kind: "skipped", reason: NO_PAGE_ID });
    expect(requests).toEqual([]);
  });

  it("follows cursor paging until the last page", async () => {
    const { app } = setup(configured);
    const first = await app.request(
      `/meta/v27.0/ads_archive?ad_reached_countries=['ALL']&ad_active_status=ALL&limit=1&fields=id,page_name`,
      { headers: { authorization: "Bearer t" } },
    );
    const page = z
      .object({ data: z.array(z.unknown()), paging: z.object({ next: z.string().optional() }) })
      .parse(await first.json());
    expect(page.data).toEqual([{ id: "780000000001", page_name: "Rival Linen Co" }]);
    expect(page.paging.next).toContain("after=");
  });

  it("answers 400 in Graph's error shape without ad_reached_countries, and 401 without a token", async () => {
    const { app } = setup(configured);
    const missing = await app.request("/meta/v27.0/ads_archive?search_terms=quilt", {
      headers: { authorization: "Bearer t" },
    });
    expect(missing.status).toBe(400);
    expect(await missing.json()).toMatchObject({ error: { type: "OAuthException", code: 100 } });
    const anonymous = await app.request("/meta/v27.0/ads_archive?ad_reached_countries=['GB']");
    expect(anonymous.status).toBe(401);
  });

  it("keeps the licensed provider as a disabled stub and parses manual captures", async () => {
    const { sources } = setup(configured);
    const provider = sources.pulls.find((source) => source.kind === "provider");
    expect(provider?.state).toEqual({ kind: "disabled", reason: LICENSED_PROVIDER_OFF });
    expect(await provider?.pull(RIVAL, WINDOW)).toEqual({ kind: "skipped", reason: LICENSED_PROVIDER_OFF });
    const capture = {
      competitorId: "1f0c6a2e-7a4b-4c1d-9e2f-3a4b5c6d7e8f",
      adUrl: "https://www.facebook.com/ads/library/?id=1",
      platform: "instagram",
      format: null,
      startDate: "2026-11-02",
      copyText: " Winter quilts ",
      landingUrl: null,
    };
    expect(sources.manual.parse(capture)).toEqual({
      kind: "parsed",
      capture: { ...capture, copyText: "Winter quilts" },
    });
    expect(sources.manual.parse({ ...capture, adUrl: "javascript:alert(1)", startDate: "soon" })).toEqual({
      kind: "invalid",
      fields: ["adUrl", "startDate"],
    });
    expect(sources.manual.parse({ ...capture, copyText: "₹".repeat(3_000) })).toEqual({
      kind: "invalid",
      fields: ["copyText"],
    });
  });
});

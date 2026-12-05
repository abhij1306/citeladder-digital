import { createLogger } from "@citeladder/core";
import { createApp } from "@citeladder/mocks-server";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { engineHttp, memoryLedger } from "../kit/index.ts";
import { NO_WAIT } from "../kit/testing.ts";
import type { MetaAdsConfig } from "./adapter.ts";
import { createAds, launchName, type NewAd, type Progress } from "./create-ads.ts";

const BASE = "http://mocks.test/meta/v27.0";
const ACCOUNT = "100000000001";
const PAGE = "400000000001";
const CAMPAIGN = "120000000001";
const AD_SET = "120000000101";

const writeLogSchema = z.object({
  writes: z.array(z.object({ method: z.string(), path: z.string(), body: z.unknown() })),
});
const statusSchema = z.object({ status: z.string() });

type Fail = { readonly path: string; readonly when: (body: string) => boolean };

async function setup(input: { readonly pageId?: string | null; readonly fail?: Fail } = {}) {
  const app = createApp();
  await app.request("/_admin/scenario/default", { method: "POST" });
  const http = engineHttp(
    { engine: "meta_ads", baseUrl: BASE, headers: { authorization: "Bearer test-token" } },
    {
      fetch: (url, init) => {
        const body = typeof init?.body === "string" ? init.body : "";
        const fail = input.fail;
        if (fail !== undefined && init?.method === "POST" && url.endsWith(fail.path) && fail.when(body)) {
          return Promise.resolve(
            Response.json(
              { error: { message: "Invalid parameter", type: "OAuthException", code: 100 } },
              { status: 400 },
            ),
          );
        }
        return Promise.resolve(app.request(url, init));
      },
      logger: createLogger("adapter-test", () => undefined),
      retry: NO_WAIT,
    },
  );
  const cfg: MetaAdsConfig = {
    http,
    adAccountId: ACCOUNT,
    pageId: input.pageId === undefined ? PAGE : input.pageId,
    ledger: memoryLedger(),
  };
  const writes = async () => writeLogSchema.parse(await (await app.request("/_admin/log?prefix=/meta")).json()).writes;
  const status = async (id: string) =>
    statusSchema.parse(
      await (await app.request(`/meta/v27.0/${id}?fields=status`, { headers: { authorization: "Bearer t" } })).json(),
    ).status;
  return { cfg, writes, status };
}

function ad(key: string): NewAd {
  return {
    key,
    image: new TextEncoder().encode(`image for ${key}`),
    primaryText: `Primary text ${key}`,
    headline: `Headline ${key}`,
    description: `Description ${key}`,
    link: `https://shop.example/p?utm_content=ad-${key}`,
  };
}

const progress: string[] = [];

const batch = (keys: readonly string[]) => ({
  campaignId: CAMPAIGN,
  adSetId: AD_SET,
  ads: keys.map(ad),
  idempotencyKey: "action:1:launch",
  onProgress: ({ ad: placed, live }: Progress) => {
    progress.push(`${placed.key} ${live ? "live" : "paused"}`);
    return Promise.resolve();
  },
});

describe("Meta createAds contract (mock Marketing API v27.0)", () => {
  it("uploads, creates creatives and paused ads, reads them back, then activates, once", async () => {
    const { cfg, writes, status } = await setup();
    progress.length = 0;
    const result = await createAds(cfg, batch(["a1", "a2"]));
    expect(progress).toEqual(["a1 paused", "a2 paused", "a1 live", "a2 live"]);
    expect(result.kind).toBe("launched");
    const live = result.kind === "launched" ? result.live : [];
    expect(live.map((placed) => placed.key)).toEqual(["a1", "a2"]);
    const log = await writes();
    expect(log.map((write) => write.path.replace(/\d{9,}/g, "<id>"))).toEqual([
      `/meta/v27.0/act_<id>/adimages`,
      `/meta/v27.0/act_<id>/adcreatives`,
      `/meta/v27.0/act_<id>/ads`,
      `/meta/v27.0/act_<id>/adimages`,
      `/meta/v27.0/act_<id>/adcreatives`,
      `/meta/v27.0/act_<id>/ads`,
      `/meta/v27.0/<id>`,
      `/meta/v27.0/<id>`,
    ]);
    expect(log[1]?.body).toMatchObject({
      name: launchName("a1"),
      object_story_spec: { page_id: PAGE, link_data: { message: "Primary text a1", name: "Headline a1" } },
    });
    expect(log[2]?.body).toMatchObject({ name: launchName("a1"), adset_id: AD_SET, status: "PAUSED" });
    expect(log.slice(6).map((write) => write.body)).toEqual([{ status: "ACTIVE" }, { status: "ACTIVE" }]);
    expect(await Promise.all(live.map((placed) => status(placed.adId)))).toEqual(["ACTIVE", "ACTIVE"]);

    const again = await createAds(cfg, batch(["a1", "a2"]));
    expect(again).toEqual({ kind: "launched", live });
    expect(await writes()).toHaveLength(log.length);
  });

  it("stops at the first ad Meta refuses while creating, so no ad goes live", async () => {
    const { cfg, status } = await setup({
      fail: { path: "/adcreatives", when: (body) => body.includes(launchName("b2")) },
    });
    const result = await createAds(cfg, batch(["b1", "b2", "b3"]));
    expect(result).toMatchObject({ kind: "stopped", failedKey: "b2", live: [] });
    const paused = result.kind === "stopped" ? result.paused : [];
    expect(paused.map((placed) => placed.key)).toEqual(["b1"]);
    expect(await status(paused[0]?.adId ?? "")).toBe("PAUSED");
  });

  it("stops at the first ad Meta refuses to activate and reports exactly the ads that went live", async () => {
    let activations = 0;
    const activation = JSON.stringify({ status: "ACTIVE" });
    const { cfg, status } = await setup({
      fail: {
        path: "",
        when: (body) => {
          if (body !== activation) return false;
          activations += 1;
          return activations === 2;
        },
      },
    });
    const result = await createAds(cfg, batch(["d1", "d2", "d3"]));
    expect(result).toMatchObject({ kind: "stopped", failedKey: "d2" });
    const report = result.kind === "stopped" ? result : null;
    expect(report?.live.map((placed) => placed.key)).toEqual(["d1"]);
    expect(report?.paused.map((placed) => placed.key)).toEqual(["d2", "d3"]);
    expect(await status(report?.live[0]?.adId ?? "")).toBe("ACTIVE");
    expect(await status(report?.paused[0]?.adId ?? "")).toBe("PAUSED");
  });

  it("keeps an ad that Meta created but that read back wrong among the paused ads it reports", async () => {
    const { cfg, status } = await setup();
    let readBacks = 0;
    const realFetch = cfg.http.fetch;
    const result = await createAds(
      {
        ...cfg,
        http: {
          ...cfg.http,
          fetch: async (url, init) => {
            const response = await realFetch(url, init);
            if (init?.method !== "GET" || !url.includes("fields=id%2Cstatus%2Cadset_id%2Ccreative")) return response;
            readBacks += 1;
            const body = z.record(z.string(), z.unknown()).parse(await response.json());
            return Response.json(readBacks === 2 ? { ...body, status: "WITH_ISSUES" } : body);
          },
        },
      },
      batch(["f1", "f2", "f3"]),
    );
    expect(result).toMatchObject({ kind: "stopped", failedKey: "f2", live: [] });
    const paused = result.kind === "stopped" ? result.paused : [];
    expect(paused.map((placed) => placed.key)).toEqual(["f1", "f2"]);
    expect(await status(paused[1]?.adId ?? "")).toBe("PAUSED");
  });

  it("aborts before writing when the ad set drifted, and refuses without a Facebook page", async () => {
    const { cfg, writes } = await setup();
    expect(await createAds(cfg, { ...batch(["e1"]), adSetId: "120000999999" })).toMatchObject({ kind: "drifted" });
    expect(await createAds(cfg, { ...batch(["e1"]), campaignId: "120000000002" })).toMatchObject({
      kind: "drifted",
      note: expect.stringContaining("belongs to campaign 120000000001"),
    });
    const noPage = await setup({ pageId: null });
    expect(await createAds(noPage.cfg, batch(["e1"]))).toMatchObject({ kind: "refused" });
    expect(await writes()).toEqual([]);
  });
});

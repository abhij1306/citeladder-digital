import { createLogger, LIMITS } from "@citeladder/core";
import { createApp } from "@citeladder/mocks-server";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { engineHttp, memoryLedger } from "../kit/index.ts";
import { NO_WAIT } from "../kit/testing.ts";
import type { MetaAdsConfig } from "./adapter.ts";
import { createAds, launchName, type NewAd, type Progress } from "./create-ads.ts";
import type { UploadedVideo } from "./media.ts";

const BASE = "http://mocks.test/meta/v27.0";
const ACCOUNT = "100000000001";
const PAGE = "400000000001";
const CAMPAIGN = "120000000001";
const AD_SET = "120000000101";

const writeLogSchema = z.object({
  writes: z.array(z.object({ method: z.string(), path: z.string(), body: z.unknown() })),
});
const statusSchema = z.object({ status: z.string() });

type Fail = {
  readonly path: string;
  readonly when: (body: string) => boolean;
  readonly answer?: (pass: () => Promise<Response>) => Promise<Response>;
};

const REJECTED = { error: { message: "Invalid parameter", type: "OAuthException", code: 100 } };
const THROTTLED = { error: { message: "User request limit reached", type: "OAuthException", code: 17 } };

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
          const pass = () => Promise.resolve(app.request(url, init));
          return fail.answer?.(pass) ?? Promise.resolve(Response.json(REJECTED, { status: 400 }));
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

const bytes = (text: string) => () => Promise.resolve(new TextEncoder().encode(text));

const nameOf = (key: string) => launchName({ key, label: `Label ${key}` });

function ad(key: string): NewAd {
  return {
    key,
    label: `Label ${key}`,
    placedAdId: null,
    campaignId: CAMPAIGN,
    adSetId: AD_SET,
    media: { kind: "image", key: `asset-${key}`, image: bytes(`image for ${key}`) },
    primaryText: `Primary text ${key}`,
    headline: `Headline ${key}`,
    description: `Description ${key}`,
    link: `https://shop.example/p?utm_content=ad-${key}`,
  };
}

const video =
  (content: string, uploadedId: string | null = null) =>
  (same: NewAd): NewAd => ({
    ...same,
    media: {
      kind: "video",
      key: `video-${content}`,
      video: bytes(content),
      contentType: "video/mp4",
      cover: bytes("cover"),
      uploadedId,
    },
  });

const progress: string[] = [];

const uploads: string[] = [];

const batch = (keys: readonly string[], change: (ad: NewAd) => NewAd = (same) => same) => ({
  ads: keys.map(ad).map(change),
  onVideo: ({ mediaKey, videoId }: UploadedVideo) => {
    uploads.push(`${mediaKey} ${videoId}`);
    return Promise.resolve();
  },
  idempotencyKey: "action:1:launch",
  refusal: () => Promise.resolve<string | null>(null),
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
      name: nameOf("a1"),
      object_story_spec: { page_id: PAGE, link_data: { message: "Primary text a1", name: "Headline a1" } },
    });
    expect(log[2]?.body).toMatchObject({ name: nameOf("a1"), adset_id: AD_SET, status: "PAUSED" });
    expect(log.slice(6).map((write) => write.body)).toEqual([{ status: "ACTIVE" }, { status: "ACTIVE" }]);
    expect(await Promise.all(live.map((placed) => status(placed.adId)))).toEqual(["ACTIVE", "ACTIVE"]);

    const again = await createAds(cfg, batch(["a1", "a2"]));
    expect(again).toEqual({ kind: "launched", live });
    expect(await writes()).toHaveLength(log.length);
  });

  it("stops at the first ad Meta refuses while creating, so no ad goes live", async () => {
    const { cfg, status } = await setup({
      fail: { path: "/adcreatives", when: (body) => body.includes(nameOf("b2")) },
    });
    const result = await createAds(cfg, batch(["b1", "b2", "b3"]));
    expect(result).toMatchObject({ kind: "stopped", failedKey: "b2", live: [] });
    const paused = result.kind === "stopped" ? result.paused : [];
    expect(paused.map((placed) => placed.key)).toEqual(["b1"]);
    expect(await status(paused[0]?.adId ?? "")).toBe("PAUSED");
  });

  it("leaves an ad and those after it paused when it may no longer go live", async () => {
    const { cfg, status } = await setup();
    const result = await createAds(cfg, {
      ...batch(["r1", "r2", "r3"]),
      refusal: (key) => Promise.resolve(key === "r2" ? "rights ended" : null),
    });
    expect(result).toMatchObject({ kind: "stopped", failedKey: "r2", note: "rights ended" });
    const report = result.kind === "stopped" ? result : null;
    expect(report?.live.map((placed) => placed.key)).toEqual(["r1"]);
    expect(report?.paused.map((placed) => placed.key)).toEqual(["r2", "r3"]);
    expect(await status(report?.paused[0]?.adId ?? "")).toBe("PAUSED");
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
    expect(
      await createAds(
        cfg,
        batch(["e1"], (same) => ({ ...same, adSetId: "120000999999" })),
      ),
    ).toMatchObject({ kind: "drifted" });
    expect(
      await createAds(
        cfg,
        batch(["e1"], (same) => ({ ...same, campaignId: "120000000002" })),
      ),
    ).toMatchObject({
      kind: "drifted",
      note: expect.stringContaining("belongs to campaign 120000000001"),
    });
    const noPage = await setup({ pageId: null });
    expect(await createAds(noPage.cfg, batch(["e1"]))).toMatchObject({ kind: "refused" });
    expect(await writes()).toEqual([]);
  });

  it("does not create an ad twice when Meta made it but the answer was lost", async () => {
    let lost = 0;
    const { cfg, writes } = await setup({
      fail: {
        path: "/ads",
        when: () => lost === 0,
        answer: async (pass) => {
          lost += 1;
          await pass();
          return Response.json({ error: { message: "Service temporarily unavailable", code: 2 } }, { status: 503 });
        },
      },
    });
    await expect(createAds(cfg, batch(["g1"]))).rejects.toThrow("HTTP 503");
    expect(await createAds(cfg, batch(["g1"]))).toMatchObject({ kind: "launched" });
    expect((await writes()).filter((write) => write.path.endsWith("/ads"))).toHaveLength(1);
  });

  it("waits instead of failing when Meta throttles the account, then finishes with no duplicates", async () => {
    let calls = 0;
    const { cfg, writes } = await setup({
      fail: {
        path: "/ads",
        when: () => {
          calls += 1;
          return calls === 2;
        },
        answer: () => Promise.resolve(Response.json(THROTTLED, { status: 400 })),
      },
    });
    expect(await createAds(cfg, batch(["h1", "h2"]))).toMatchObject({
      kind: "waiting",
      note: expect.stringContaining("Meta asked to slow down"),
    });
    const done = await createAds(cfg, batch(["h1", "h2"]));
    expect(done.kind === "launched" ? done.live.map((placed) => placed.key) : done).toEqual(["h1", "h2"]);
    expect((await writes()).filter((write) => write.path.endsWith("/ads"))).toHaveLength(2);
  });

  it("finds an ad it already made by its id, even when a person renamed it in Ads Manager", async () => {
    const { cfg, writes } = await setup();
    const first = await createAds(cfg, batch(["k1"]));
    const adId = first.kind === "launched" ? (first.live[0]?.adId ?? "") : "";
    const again = await createAds(
      cfg,
      batch(["renamed"], (same) => ({ ...same, placedAdId: adId })),
    );
    expect(again).toMatchObject({ kind: "launched", live: [{ key: "renamed", adId }] });
    expect((await writes()).filter((write) => write.path.endsWith("/ads"))).toHaveLength(1);
  });

  it("names ads readably and keeps the name within Meta's length", () => {
    expect(launchName({ key: "k1", label: "quilt-summer" })).toBe("quilt-summer | cl-k1");
    const long = launchName({ key: "k1", label: "q".repeat(500) });
    expect(long).toHaveLength(LIMITS.metaAdNameChars);
    expect(long.endsWith(" | cl-k1")).toBe(true);
  });

  it("checks every ad set before the first write, including Meta's limit of ads per ad set", async () => {
    const { cfg, writes } = await setup();
    const mixed = batch(["i1", "i2"], (same) => (same.key === "i2" ? { ...same, adSetId: "120000999999" } : same));
    expect(await createAds(cfg, mixed)).toMatchObject({ kind: "drifted" });
    const crowd = batch(Array.from({ length: LIMITS.metaAdsPerAdSet }, (_, index) => `crowd${index}`));
    expect(await createAds(cfg, crowd)).toMatchObject({
      kind: "refused",
      note: expect.stringContaining("over Meta's limit of 50"),
    });
    expect(await writes()).toEqual([]);
  });

  it("uploads each video once with its cover, waits until Meta has processed it, then creates the ads", async () => {
    const { cfg, writes } = await setup();
    uploads.length = 0;
    const result = await createAds(cfg, batch(["j1", "j2"], video("clip")));
    expect(result.kind).toBe("launched");
    expect(uploads).toHaveLength(1);
    const log = await writes();
    expect(log.map((write) => write.path.split("/").at(-1)?.replace(/^\d+$/, "<id>"))).toEqual([
      "advideos",
      "adimages",
      "adcreatives",
      "ads",
      "adcreatives",
      "ads",
      "<id>",
      "<id>",
    ]);
    expect(log[2]?.body).toMatchObject({
      object_story_spec: {
        video_data: {
          video_id: uploads[0]?.split(" ")[1],
          title: "Headline j1",
          call_to_action: { value: { link: ad("j1").link } },
        },
      },
    });
  });

  it("keeps a slow video for the next attempt and creates no ad until it is ready", async () => {
    const { cfg, writes } = await setup();
    uploads.length = 0;
    expect(await createAds(cfg, batch(["k1"], video("slow")))).toMatchObject({
      kind: "waiting",
      note: expect.stringContaining("still processing"),
    });
    const uploadedId = uploads[0]?.split(" ")[1] ?? "";
    expect(await writes()).toHaveLength(1);
    expect(await createAds(cfg, batch(["k1"], video("slow", uploadedId)))).toMatchObject({ kind: "launched" });
    expect((await writes()).filter((write) => write.path.endsWith("/advideos"))).toHaveLength(1);
  });

  it("refuses a video Meta cannot use before any ad exists", async () => {
    const { cfg, writes } = await setup();
    expect(await createAds(cfg, batch(["l1"], video("broken")))).toMatchObject({
      kind: "refused",
      note: expect.stringContaining("export it again"),
    });
    expect((await writes()).map((write) => write.path.split("/").at(-1))).toEqual(["advideos"]);
  });
});

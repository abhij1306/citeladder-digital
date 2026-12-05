import { createHash } from "node:crypto";
import { createLogger } from "@citeladder/core";
import { createApp } from "@citeladder/mocks-server";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { engineHttp, memoryLedger } from "../kit/index.ts";
import { NO_WAIT } from "../kit/testing.ts";
import {
  applyBudget,
  hashedIdentifiers,
  metaAdsHealth,
  metaAdsTargetFromEnv,
  pauseAd,
  retireCreative,
  syncCustomAudience,
  type MetaAdsConfig,
} from "./adapter.ts";
import { adsManagerUrl } from "./links.ts";

const ORIGIN = "http://mocks.test";
const BASE = `${ORIGIN}/meta/v27.0`;
const ACCOUNT = "100000000001";
const CAMPAIGN = "120000000001";
const NO_BUDGET_CAMPAIGN = "120000000002";
const AD = "120000000201";
const SHARED_CREATIVE_ADS = ["120000000201"];

const writeLogSchema = z.object({
  writes: z.array(z.object({ method: z.string(), path: z.string(), body: z.unknown() })),
});
const nodeSchema = z.object({ id: z.string(), status: z.string().optional(), daily_budget: z.string().optional() });

async function setup(scenario = "default") {
  const app = createApp();
  await app.request(`/_admin/scenario/${scenario}`, { method: "POST" });
  const requests: { method: string; url: string; headers: Headers }[] = [];
  const http = engineHttp(
    { engine: "meta_ads", baseUrl: BASE, headers: { authorization: "Bearer test-token" } },
    {
      fetch: async (url, init) => {
        requests.push({ method: init?.method ?? "GET", url, headers: new Headers(init?.headers) });
        return app.request(url, init);
      },
      logger: createLogger("adapter-test", () => undefined),
      retry: NO_WAIT,
    },
  );
  const cfg: MetaAdsConfig = { http, adAccountId: ACCOUNT, pageId: null, ledger: memoryLedger() };
  const writes = async () => writeLogSchema.parse(await (await app.request("/_admin/log?prefix=/meta")).json()).writes;
  const node = async (id: string) =>
    nodeSchema.parse(
      await (
        await app.request(`/meta/v27.0/${id}?fields=status,daily_budget`, { headers: { authorization: "Bearer t" } })
      ).json(),
    );
  return { cfg, writes, node, requests };
}

describe("Meta Ads adapter contract (mock Marketing API v27.0)", () => {
  it("changes a campaign's daily budget once, with an idempotency key, and the write lands in the mock log", async () => {
    const { cfg, writes, node, requests } = await setup();
    const change = { campaignId: CAMPAIGN, dailyBudgetPaise: 650_000, expectedPaise: 500_000, idempotencyKey: "act-1" };
    await expect(applyBudget(cfg, change)).resolves.toEqual({ kind: "applied", ref: CAMPAIGN });
    await expect(applyBudget(cfg, change)).resolves.toEqual({ kind: "unchanged", ref: CAMPAIGN });
    expect(await node(CAMPAIGN)).toMatchObject({ daily_budget: "650000" });
    expect(await writes()).toEqual([
      { method: "POST", path: `/meta/v27.0/${CAMPAIGN}`, body: { daily_budget: 650_000 } },
    ]);
    const post = requests.find((request) => request.method === "POST");
    expect(post?.headers.get("idempotency-key")).toBe("act-1");
    expect(post?.headers.get("authorization")).toBe("Bearer test-token");
  });

  it("aborts with a note when the budget drifted since approval, and refuses campaigns without a daily budget", async () => {
    const { cfg, writes } = await setup();
    await expect(
      applyBudget(cfg, {
        campaignId: CAMPAIGN,
        dailyBudgetPaise: 650_000,
        expectedPaise: 450_000,
        idempotencyKey: "a",
      }),
    ).resolves.toEqual({ kind: "drifted", note: `campaign ${CAMPAIGN} daily budget is 500000 paise, expected 450000` });
    await expect(
      applyBudget(cfg, {
        campaignId: NO_BUDGET_CAMPAIGN,
        dailyBudgetPaise: 1_000,
        expectedPaise: 1_000,
        idempotencyKey: "b",
      }),
    ).resolves.toMatchObject({ kind: "refused" });
    await expect(
      applyBudget(cfg, { campaignId: "999", dailyBudgetPaise: 1_000, expectedPaise: 1_000, idempotencyKey: "c" }),
    ).resolves.toEqual({ kind: "drifted", note: "campaign 999 no longer exists in Meta" });
    await expect(
      applyBudget(cfg, { campaignId: CAMPAIGN, dailyBudgetPaise: 0, expectedPaise: 500_000, idempotencyKey: "d" }),
    ).resolves.toMatchObject({ kind: "refused" });
    expect(await writes()).toEqual([]);
  });

  it("pauses an active ad once and reports a paused ad as unchanged", async () => {
    const { cfg, writes, node } = await setup();
    await expect(pauseAd(cfg, { adId: AD, idempotencyKey: "pause-1" })).resolves.toEqual({ kind: "applied", ref: AD });
    await expect(pauseAd(cfg, { adId: AD, idempotencyKey: "pause-1" })).resolves.toEqual({
      kind: "unchanged",
      ref: AD,
    });
    expect(await node(AD)).toMatchObject({ status: "PAUSED" });
    expect(await writes()).toEqual([{ method: "POST", path: `/meta/v27.0/${AD}`, body: { status: "PAUSED" } }]);
  });

  it("retires a creative by pausing every active ad that uses it", async () => {
    const { cfg, writes } = await setup();
    const creative = { creativeId: "120000000301", idempotencyKey: "retire-1" };
    await expect(retireCreative(cfg, creative)).resolves.toEqual({ kind: "applied", ref: "120000000301" });
    await expect(retireCreative(cfg, creative)).resolves.toEqual({ kind: "unchanged", ref: "120000000301" });
    await expect(retireCreative(cfg, { creativeId: "1", idempotencyKey: "x" })).resolves.toMatchObject({
      kind: "drifted",
    });
    expect((await writes()).map((write) => write.path)).toEqual(SHARED_CREATIVE_ADS.map((id) => `/meta/v27.0/${id}`));
  });

  it("uploads only consented members, hashed, to a new or existing custom audience", async () => {
    const { cfg, writes } = await setup();
    const members = [
      { email: " Customer10001@Example.com ", phone: "+91 98000 10001", adsConsent: true },
      { email: "customer10002@example.com", phone: null, adsConsent: false },
      { email: null, phone: "+91 98000 10003", adsConsent: true },
    ];
    const input = { segmentId: "baby_buyers", name: "CiteLadder: Baby buyers", members, idempotencyKey: "aud-1" };
    const first = await syncCustomAudience(cfg, input);
    if (first.kind !== "applied") throw new Error(`expected applied, got ${first.kind}`);
    await expect(syncCustomAudience(cfg, input)).resolves.toEqual({ kind: "unchanged", ref: first.ref });
    const logged = await writes();
    expect(logged.map((write) => write.path)).toEqual([
      `/meta/v27.0/act_${ACCOUNT}/customaudiences`,
      `/meta/v27.0/${first.ref}/users`,
      `/meta/v27.0/${first.ref}/users`,
    ]);
    expect(logged.slice(1).map((write) => write.body)).toEqual([
      { schema: "EMAIL_SHA256", count: 1 },
      { schema: "PHONE_SHA256", count: 2 },
    ]);
    const hashed = hashedIdentifiers(members);
    expect(hashed.emails).toEqual([createHash("sha256").update("customer10001@example.com").digest("hex")]);
    expect(hashed.skipped).toBe(1);
    expect(JSON.stringify(logged)).not.toContain("example.com");

    const again = await syncCustomAudience(cfg, { ...input, idempotencyKey: "aud-2" });
    expect(again).toEqual(first);
    await expect(
      syncCustomAudience(cfg, {
        ...input,
        members: [{ email: "customer10002@example.com", phone: null, adsConsent: false }],
        idempotencyKey: "aud-3",
      }),
    ).resolves.toMatchObject({ kind: "refused" });
  });

  it("retries a throttled answer and reports health", async () => {
    const { cfg, requests } = await setup("throttled");
    await expect(pauseAd(cfg, { adId: AD, idempotencyKey: "p" })).resolves.toEqual({ kind: "applied", ref: AD });
    expect(requests.filter((request) => request.url.includes(AD))).toHaveLength(3);
    await expect(metaAdsHealth(cfg)).resolves.toMatchObject({ kind: "ok" });
  });

  it("fails, rather than reporting drift, when Meta refuses the request itself", async () => {
    const { cfg, writes } = await setup();
    const unauthorized = { ...cfg, http: { ...cfg.http, headers: {} } };
    await expect(
      applyBudget(unauthorized, {
        campaignId: CAMPAIGN,
        dailyBudgetPaise: 1_000,
        expectedPaise: 500_000,
        idempotencyKey: "u",
      }),
    ).rejects.toThrow("HTTP 401");
    expect(await writes()).toEqual([]);
  });

  it("reads its target per client from env and builds Ads Manager links", () => {
    const settings = { fetch, logger: createLogger("adapter-test", () => undefined) };
    expect(metaAdsTargetFromEnv({}, { clientSlug: "demo", settings })).toBeNull();
    const target = metaAdsTargetFromEnv(
      { META_GRAPH_BASE_URL: BASE, META_ACCESS_TOKEN_DEMO: "tok", META_AD_ACCOUNT_DEMO: `act_${ACCOUNT}` },
      { clientSlug: "demo", settings },
    );
    expect(target?.adAccountId).toBe(ACCOUNT);
    expect(target?.http.headers).toEqual({ authorization: "Bearer tok" });
    expect(adsManagerUrl(ACCOUNT, CAMPAIGN)).toBe(
      `https://adsmanager.facebook.com/adsmanager/manage/campaigns?act=${ACCOUNT}&selected_campaign_ids=${CAMPAIGN}`,
    );
  });
});

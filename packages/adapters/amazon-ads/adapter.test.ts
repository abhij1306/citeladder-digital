import { createLogger } from "@citeladder/core";
import { createApp } from "@citeladder/mocks-server";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { memoryLedger } from "../kit/index.ts";
import { NO_WAIT } from "../kit/testing.ts";
import {
  addNegativeKeywords,
  amazonAdsFromEnv,
  amazonAdsHealth,
  campaignReport,
  changeBids,
  keywordReport,
  listCampaigns,
  listKeywords,
  listNegativeKeywords,
  listTargets,
  pauseCampaign,
  productReport,
  searchTermReport,
  setCampaignBudget,
  targetReport,
} from "./adapter.ts";

const ORIGIN = "http://mocks.test";
const ENV = {
  AMAZON_ADS_API_BASE: `${ORIGIN}/amazon-ads`,
  AMAZON_ADS_LWA_URL: `${ORIGIN}/amazon-ads/auth/o2/token`,
  AMAZON_ADS_CLIENT_ID: "amzn1.application-oa2-client.ads",
  AMAZON_ADS_CLIENT_SECRET: "test-secret",
  AMAZON_ADS_REFRESH_TOKEN_DEMO: "Atzr|test-refresh",
  AMAZON_ADS_PROFILE_ID_DEMO: "3300000000000001",
};
const KELP = "310000000001";
const AC_BLANKET = "310000000002";
const CUSHIONS = "310000000003";
const NOVEMBER = { from: "2026-11-01", to: "2026-11-30" };
const writeLogSchema = z.object({ writes: z.array(z.object({ method: z.string(), path: z.string() })) });

async function setup(env: Readonly<Record<string, string>> = ENV, throttled: string | null = null) {
  const app = createApp();
  let throttle = throttled;
  await app.request("/_admin/scenario/demo", { method: "POST" });
  const headers: Headers[] = [];
  const settings = {
    fetch: async (url: string, init?: RequestInit) => {
      headers.push(new Headers(init?.headers));
      if (throttle !== null && new URL(url).pathname === throttle) {
        throttle = null;
        return new Response(JSON.stringify({ code: "429", details: "throttled" }), { status: 429 });
      }
      return app.request(url, init);
    },
    logger: createLogger("amazon-ads-test", () => undefined),
    retry: NO_WAIT,
  };
  const cfg = amazonAdsFromEnv(env, { clientSlug: "demo", settings, ledger: memoryLedger() });
  if (cfg === null) throw new Error("not configured");
  const writes = async () =>
    writeLogSchema.parse(await (await app.request("/_admin/log?prefix=/amazon-ads")).json()).writes;
  return { cfg, headers, writes };
}

describe("amazonAds adapter against the mock Ads API", () => {
  it("is not configured without a profile and refuses plain http off local hosts", () => {
    const settings = { fetch, logger: createLogger("t", () => undefined) };
    expect(
      amazonAdsFromEnv(
        { ...ENV, AMAZON_ADS_PROFILE_ID_DEMO: "" },
        { clientSlug: "demo", settings, ledger: memoryLedger() },
      ),
    ).toBeNull();
    expect(() =>
      amazonAdsFromEnv(
        { ...ENV, AMAZON_ADS_API_BASE: "http://advertising-api-eu.amazon.com" },
        { clientSlug: "demo", settings, ledger: memoryLedger() },
      ),
    ).toThrow("must use https");
    expect(() =>
      amazonAdsFromEnv(
        { ...ENV, AMAZON_ADS_LWA_URL: "http://lwa/auth/o2/token" },
        { clientSlug: "demo", settings, ledger: memoryLedger() },
      ),
    ).toThrow("AMAZON_ADS_LWA_URL must use https");
  });

  it("checks health on the profile and sends the LWA token, client id and profile scope", async () => {
    const { cfg, headers } = await setup();
    expect(await amazonAdsHealth(cfg)).toEqual({
      kind: "ok",
      detail: "advertising profile 3300000000000001 (IN, INR) answers",
    });
    const sent = headers.at(-1);
    expect(sent?.get("authorization")).toMatch(/^Bearer Atza\|/);
    expect(sent?.get("amazon-advertising-api-scope")).toBe("3300000000000001");
    const other = await setup({ ...ENV, AMAZON_ADS_PROFILE_ID_DEMO: "3300000000000099" });
    expect(await amazonAdsHealth(other.cfg)).toMatchObject({ kind: "down" });
  });

  it("lists campaigns, keywords and targets with amounts in paise-safe rupees, retrying a throttled call", async () => {
    const { cfg } = await setup(ENV, "/amazon-ads/sp/campaigns/list");
    const campaigns = await listCampaigns(cfg, [KELP, AC_BLANKET]);
    expect(campaigns.map((row) => [row.campaignId, row.state, row.budget.budget])).toEqual([
      [KELP, "ENABLED", 1500],
      [AC_BLANKET, "ENABLED", 400],
    ]);
    const keywords = await listKeywords(cfg, KELP);
    expect(keywords.map((row) => row.keywordText)).toContain("free bed sheet");
    expect((await listTargets(cfg, AC_BLANKET)).map((row) => row.bid)).toEqual([10]);
  });

  it("reads campaign, keyword, target, search-term and product reports as daily rows", async () => {
    const { cfg } = await setup();
    const [campaigns, keywords, targets, terms, products] = await Promise.all([
      campaignReport(cfg, NOVEMBER),
      keywordReport(cfg, NOVEMBER),
      targetReport(cfg, NOVEMBER),
      searchTermReport(cfg, NOVEMBER),
      productReport(cfg, NOVEMBER),
    ]);
    const spend = (rows: readonly { readonly cost: number }[]) =>
      Math.round(rows.reduce((sum, row) => sum + row.cost, 0));
    expect(spend(campaigns)).toBe(49_000);
    expect(spend(products)).toBe(49_000);
    expect(new Set(products.map((row) => row.advertisedAsin)).size).toBe(3);
    expect(targets.every((row) => row.campaignId === AC_BLANKET)).toBe(true);
    expect(keywords.every((row) => row.campaignId !== AC_BLANKET)).toBe(true);
    const wasted = terms.filter((row) => row.searchTerm === "free bed sheet");
    expect(spend(wasted)).toBe(2_400);
    expect(wasted.every((row) => row.purchases7d === 0)).toBe(true);
  });

  it("adds only missing exact negatives and answers unchanged the second time", async () => {
    const { cfg, writes } = await setup();
    const input = { campaignId: KELP, terms: ["Free bed sheet", "cotton bedsheet double cheap"], idempotencyKey: "k1" };
    expect(await addNegativeKeywords(cfg, input)).toEqual({ kind: "applied", ref: KELP });
    expect(await addNegativeKeywords(cfg, input)).toEqual({ kind: "unchanged", ref: KELP });
    expect((await listNegativeKeywords(cfg, KELP)).map((row) => [row.keywordText, row.matchType])).toEqual([
      ["free bed sheet", "NEGATIVE_EXACT"],
      ["cotton bedsheet double cheap", "NEGATIVE_EXACT"],
    ]);
    expect((await writes()).map((row) => row.path)).toEqual(["/amazon-ads/sp/campaignNegativeKeywords"]);
    expect(await addNegativeKeywords(cfg, { ...input, campaignId: "319999999999" })).toMatchObject({ kind: "drifted" });
  });

  it("re-checks the budget before writing and reports drift instead of overwriting", async () => {
    const { cfg } = await setup();
    const drifted = await setCampaignBudget(cfg, {
      campaignId: CUSHIONS,
      dailyBudgetPaise: 45_000,
      expectedPaise: 25_000,
      idempotencyKey: "b0",
    });
    expect(drifted).toEqual({
      kind: "drifted",
      note: `campaign ${CUSHIONS} daily budget is 30000 paise, expected 25000`,
    });
    const input = { campaignId: CUSHIONS, dailyBudgetPaise: 45_000, expectedPaise: 30_000, idempotencyKey: "b1" };
    expect(await setCampaignBudget(cfg, input)).toEqual({ kind: "applied", ref: CUSHIONS });
    expect(await setCampaignBudget(cfg, input)).toEqual({ kind: "unchanged", ref: CUSHIONS });
    const [campaign] = await listCampaigns(cfg, [CUSHIONS]);
    expect(campaign?.budget.budget).toBe(450);
  });

  it("pauses an enabled campaign once and changes enabled bids once per key", async () => {
    const { cfg } = await setup();
    expect(await pauseCampaign(cfg, { campaignId: AC_BLANKET, idempotencyKey: "p1" })).toEqual({
      kind: "applied",
      ref: AC_BLANKET,
    });
    expect(await pauseCampaign(cfg, { campaignId: AC_BLANKET, idempotencyKey: "p1" })).toEqual({
      kind: "unchanged",
      ref: AC_BLANKET,
    });
    expect(await changeBids(cfg, { campaignId: AC_BLANKET, changePct: -20, idempotencyKey: "c0" })).toMatchObject({
      kind: "drifted",
    });
    expect(await changeBids(cfg, { campaignId: KELP, changePct: -25, idempotencyKey: "c1" })).toEqual({
      kind: "applied",
      ref: KELP,
    });
    expect(await changeBids(cfg, { campaignId: KELP, changePct: -25, idempotencyKey: "c1" })).toEqual({
      kind: "unchanged",
      ref: KELP,
    });
    expect(new Set((await listKeywords(cfg, KELP)).map((row) => row.bid))).toEqual(new Set([10.5]));
  });
});

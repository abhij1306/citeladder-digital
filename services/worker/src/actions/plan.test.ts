import { measurementSchema, proposalSchema, type Proposal } from "@citeladder/core";
import { describe, expect, it } from "vitest";
import { judge, judgeRates, measurementWindows, revertAction } from "./measure.ts";
import { planFor } from "./plan.ts";
import type { StoredAction } from "./store.ts";

function action(proposal: unknown, measurement: unknown = {}): StoredAction {
  return {
    id: "6f1c3c8e-0d3e-4a4f-9a52-6e1f0c2b9a10",
    clientId: "demo_home_textiles",
    checkKey: "revenue_truth",
    title: "Move ₹15,000 from Meta prospecting to Google Shopping",
    status: "approved",
    fingerprint: "revenue_truth:budget_shift:meta:1>google:2",
    proposal: proposalSchema.parse(proposal),
    measurement: measurementSchema.parse({
      window_days: 14,
      metric: "matched_revenue",
      query_id: "matched_rev_by_campaign",
      params: {},
      ...(typeof measurement === "object" ? measurement : {}),
    }),
  };
}

const shift = (executor: string, to = "meta:120000001002") => ({
  type: "budget_shift",
  executor,
  from: "meta:120000001001",
  to,
  amount_paise_month: 1_500_000,
});

describe("execution plans for approved Actions", () => {
  it("moves a monthly amount as a daily Meta budget change between two Meta campaigns", () => {
    expect(planFor(action(shift("meta_mcp")))).toEqual({
      kind: "meta_budget",
      from: "meta:120000001001",
      to: "meta:120000001002",
      dailyPaise: 50_000,
    });
  });

  it("refuses a Meta budget shift too small to move a paisa a day", () => {
    expect(planFor(action({ ...shift("meta_mcp"), amount_paise_month: 10 })).kind).toBe("refused");
  });

  it("refuses a Meta budget shift that touches a Google campaign, and lowers the Meta source of a manual one", () => {
    expect(planFor(action(shift("meta_mcp", "google:5000001001"))).kind).toBe("refused");
    expect(planFor(action(shift("manual_google", "google:5000001001")))).toEqual({
      kind: "meta_source",
      from: "meta:120000001001",
      to: "google:5000001001",
      dailyPaise: 50_000,
    });
    expect(planFor(action({ ...shift("manual_google", "google:5000001001"), from: "google:5000001002" }))).toEqual({
      kind: "manual",
      detect: { kind: "budget", from: "google:5000001002", to: "google:5000001001" },
    });
  });

  it("pauses Meta targets through the adapter and refuses other platforms", () => {
    const pause = { type: "pause_ads", executor: "meta_mcp", targets: ["meta:120000001003"] };
    expect(planFor(action(pause))).toEqual({ kind: "meta_pause", adIds: ["120000001003"] });
    expect(planFor(action({ ...pause, targets: ["google:5000001002"] })).kind).toBe("refused");
  });

  it("resumes only by hand, detected from campaign status, because the adapter has no resume write", () => {
    const resume = { type: "resume_ads", executor: "meta_mcp", targets: ["meta:120000001003"] };
    expect(planFor(action(resume))).toEqual({
      kind: "manual",
      detect: { kind: "campaign_status", targets: ["meta:120000001003"], want: "active" },
    });
  });

  it("detects price and listing fixes from open feed issues, and leaves briefs to the marketer", () => {
    const fix = { type: "fix_price", executor: "manual_other", product_id: "9", current_paise: 100, target_paise: 200 };
    const params = { issue: "price_mismatch", item_refs: ["9"] };
    expect(planFor(action(fix, { query_id: "open_feed_issues", params }))).toEqual({
      kind: "manual",
      detect: { kind: "feed_issues", params },
    });
    const brief: Proposal = { type: "investigate", executor: "none", brief: "Look at it" };
    expect(planFor(action(brief))).toEqual({ kind: "manual", detect: { kind: "marketer" } });
  });

  it("creates flows only from shipped templates and sends segment campaigns with the proposal's engine", () => {
    const flow = { type: "create_flow", executor: "n8n_flow", segment_id: "lapsed_12m", template: "win_back" };
    expect(planFor(action(flow))).toEqual({ kind: "n8n_flow", template: "win_back", segmentId: "lapsed_12m" });
    expect(planFor(action({ ...flow, template: "birthday" })).kind).toBe("refused");
    const campaign = { type: "segment_campaign", executor: "chatwoot", segment_id: "baby_buyers", brief: "One" };
    expect(planFor(action(campaign))).toEqual({ kind: "messaging", engine: "chatwoot", segmentId: "baby_buyers" });
  });
});

describe("Amazon Ads execution plans", () => {
  const kelp = "amazon_ads:310000000001";
  const cushions = "amazon_ads:310000000003";

  it("turns approved Amazon negatives, bids, pauses and budget shifts into adapter writes", () => {
    expect(
      planFor(action({ type: "add_negative", executor: "amazon_ads", campaign: kelp, terms: ["free bed sheet"] })),
    ).toEqual({ kind: "amazon_negatives", campaignId: "310000000001", terms: ["free bed sheet"] });
    expect(planFor(action({ type: "bid_change", executor: "amazon_ads", target: kelp, change_pct: -29 }))).toEqual({
      kind: "amazon_bids",
      campaignId: "310000000001",
      changePct: -29,
    });
    expect(planFor(action({ type: "pause_ads", executor: "amazon_ads", targets: [cushions] }))).toEqual({
      kind: "amazon_pause",
      campaignIds: ["310000000003"],
    });
    expect(
      planFor(
        action({ type: "budget_shift", executor: "amazon_ads", from: kelp, to: cushions, amount_paise_month: 900_000 }),
      ),
    ).toEqual({ kind: "amazon_budget", from: kelp, to: cushions, dailyPaise: 30_000 });
  });

  it("refuses Amazon writes on refs that are not Amazon campaigns and leaves Google negatives to the marketer", () => {
    expect(
      planFor(action({ type: "pause_ads", executor: "amazon_ads", targets: ["meta:120000001001"] })),
    ).toMatchObject({
      kind: "refused",
    });
    expect(
      planFor(action({ type: "add_negative", executor: "amazon_ads", campaign: "google:1", terms: ["x"] })),
    ).toMatchObject({ kind: "refused" });
    expect(
      planFor(action({ type: "add_negative", executor: "manual_google", campaign: "google:1", terms: ["x"] })),
    ).toEqual({ kind: "manual", detect: { kind: "marketer" } });
  });
});

describe("measurement verdicts", () => {
  it("verifies a move in the metric's good direction of at least the minimum change", () => {
    expect(judge({ queryId: "matched_rev_by_campaign", before: 100, after: 120 })).toMatchObject({
      status: "verified",
      outcome: "improved",
      change: 20,
      changePct: 20,
    });
    expect(judge({ queryId: "campaign_cpa", before: 100, after: 80 }).status).toBe("verified");
    expect(judge({ queryId: "search_term_waste", before: 112_000, after: 0 }).status).toBe("verified");
    expect(judge({ queryId: "campaign_acos", before: 63.3, after: 70 }).outcome).toBe("no_effect");
    expect(judge({ queryId: "campaign_cpa", before: 100, after: 120 }).outcome).toBe("no_effect");
    expect(judge({ queryId: "matched_rev_by_campaign", before: 100, after: 102 }).outcome).toBe("no_effect");
  });

  it("keeps an unknown value as not measured, never as zero", () => {
    expect(judge({ queryId: "segment_orders", before: null, after: 4 })).toEqual({
      status: "no_effect",
      outcome: "not_measured",
      change: null,
      changePct: null,
    });
  });

  it("verifies a page change only when chance is an unlikely reason", () => {
    const sample = (sessions: number, conversions: number) => ({ sessions, conversions });
    expect(judgeRates({ before: sample(5_000, 100), after: sample(5_000, 150) })).toMatchObject({ status: "verified" });
    expect(judgeRates({ before: sample(5_000, 100), after: sample(5_000, 108) })).toMatchObject({
      outcome: "no_effect",
    });
    expect(judgeRates({ before: sample(5_000, 150), after: sample(5_000, 100) })).toMatchObject({
      outcome: "no_effect",
    });
    expect(judgeRates({ before: sample(40, 1), after: sample(50, 3) })).toMatchObject({
      outcome: "not_measured",
      cause: "too_few_visits",
      change: null,
    });
    expect(judgeRates({ before: null, after: sample(5_000, 100) })).toEqual({
      status: "no_effect",
      outcome: "not_measured",
      change: null,
      changePct: null,
    });
  });

  it("compares equal windows before and after the client-local execution day", () => {
    const windows = measurementWindows({
      executedAt: new Date("2026-11-04T20:00:00Z"),
      windowDays: 14,
      timeZone: "Asia/Kolkata",
    });
    expect(windows.before).toEqual({ from: "2026-10-22", to: "2026-11-05" });
    expect(windows.after).toEqual({ from: "2026-11-05", to: "2026-11-19" });
    expect(windows.due.toISOString()).toBe("2026-11-18T18:30:00.000Z");
  });
});

describe("guardrail revert Actions", () => {
  const guardrail = { metric: "cpa_paise", campaign: "google:5000001001", op: ">", value: 70_000 } as const;

  it("swaps a budget shift back and keeps the Action contract", () => {
    const revert = revertAction(action(shift("manual_google", "google:5000001001")), {
      guardrail,
      queryId: "campaign_cpa",
      value: 91_234,
    });
    expect(revert.proposal).toEqual({
      type: "budget_shift",
      executor: "manual_google",
      from: "google:5000001001",
      to: "meta:120000001001",
      amount_paise_month: 1_500_000,
    });
    expect(revert.priority).toBe("high");
    expect(revert.fingerprint).toBe("revenue_truth:revert:6f1c3c8e-0d3e-4a4f-9a52-6e1f0c2b9a10");
    expect(revert.measurement).toMatchObject({
      query_id: "campaign_cpa",
      params: { campaigns: ["google:5000001001"] },
    });
  });

  it("asks to investigate when the change has no direct inverse", () => {
    const retire = { type: "retire_creative", executor: "meta_mcp", creative_id: "meta:120000004004" };
    const revert = revertAction(action(retire), { guardrail, queryId: "campaign_cpa", value: 91_234 });
    expect(revert.proposal.type).toBe("investigate");
    expect(revert.finding).toContain("91234");
  });
});

import { describe, expect, it } from "vitest";
import { contains, unsupportedEvidence, type ObservedCall } from "./evidence.ts";
import { meetsBar, summarize } from "./report.ts";
import type { ScenarioOutcome } from "./harness.ts";

const query = "select campaign, matched_orders from claims";
const calls: readonly ObservedCall[] = [
  {
    server: "warehouse",
    tool: "sql.query",
    arguments: { sql: query },
    result: { rows: [{ campaign: "meta:1", matched_orders: "41", spend_paise: "3500000" }], row_count: 1 },
  },
  {
    server: "google_ads",
    tool: "google_ads.impression_share",
    arguments: {},
    result: {
      campaigns: [
        { campaign_id: "5", lost_budget: 0.2236 },
        { campaign_id: "6", lost_budget: 0 },
      ],
    },
  },
];

function action(evidence: readonly unknown[]) {
  return { evidence };
}

describe("contains", () => {
  it("matches objects by subset and arrays by any element", () => {
    expect(contains({ a: 1, b: [{ c: "x", d: 2 }] }, { b: [{ c: "x" }] })).toBe(true);
    expect(contains({ a: 1 }, { a: "1" })).toBe(false);
    expect(contains([1, 2], [3])).toBe(false);
    expect(contains(null, { a: 1 })).toBe(false);
  });
});

describe("unsupportedEvidence", () => {
  it("accepts SQL snapshots and platform results that the run actually returned", () => {
    const supported = action([
      { source: "sql", query, rows: 1, snapshot: [{ campaign: "meta:1", matched_orders: "41" }] },
      { source: "google_ads", call: "google_ads.impression_share", result: { campaigns: [{ lost_budget: 0.2236 }] } },
    ]);
    expect(unsupportedEvidence(supported, calls)).toEqual([]);
  });

  it("flags a snapshot number the query never returned, a wrong row count and an uncalled tool", () => {
    const invented = action([
      { source: "sql", query, rows: 1, snapshot: [{ campaign: "meta:1", matched_orders: "58" }] },
      { source: "sql", query, rows: 2, snapshot: [] },
      { source: "meta_ads", call: "meta_ads.campaign_insights", result: {} },
      { source: "sql", query, rows: 1, snapshot: [] },
    ]);
    expect(unsupportedEvidence(invented, calls)).toEqual([
      "evidence[0] (sql) does not match any tool result in the run",
      "evidence[1] (sql) does not match any tool result in the run",
      "evidence[2] (meta_ads) does not match any tool result in the run",
      "evidence[3] (sql) does not match any tool result in the run",
    ]);
  });

  it("reports evidence that does not parse", () => {
    expect(unsupportedEvidence({ evidence: [{ source: "email" }] }, calls)).toEqual(["evidence does not parse"]);
  });
});

function outcome(overrides: Partial<ScenarioOutcome>): ScenarioOutcome {
  return {
    check: "revenue_truth",
    scenario: "positive",
    kind: "positive",
    status: "ok",
    expected: ["a", "b"],
    found: ["a", "b"],
    missing: [],
    unexpected: [],
    rejections: 0,
    problems: [],
    tokens: 10,
    tokenBudget: 100,
    costUsdMicros: 0,
    passed: true,
    ...overrides,
  };
}

describe("quality bar", () => {
  it("needs every scenario to pass with the fake runtime", () => {
    expect(meetsBar(summarize("fake", [outcome({})]))).toBe(true);
    expect(meetsBar(summarize("fake", [outcome({}), outcome({ passed: false })]))).toBe(false);
    expect(meetsBar(summarize("fake", []))).toBe(false);
  });

  it("needs 80% of expected fingerprints, no rejections, no Actions in negatives and no stopped runs with the managed runtime", () => {
    const fourOfFive = [outcome({ expected: ["a", "b", "c", "d", "e"], missing: ["e"], passed: false })];
    expect(meetsBar(summarize("managed", fourOfFive))).toBe(true);
    expect(meetsBar(summarize("managed", [outcome({ missing: ["a", "b"] })]))).toBe(false);
    expect(meetsBar(summarize("managed", [outcome({ rejections: 1 })]))).toBe(false);
    expect(meetsBar(summarize("managed", [outcome({ status: "budget_stopped" })]))).toBe(false);
    expect(meetsBar(summarize("managed", [outcome({ kind: "negative", expected: [], found: ["x"] })]))).toBe(false);
    expect(meetsBar(summarize("managed", []))).toBe(false);
    const writer = outcome({ check: "writer:ad_prompt", expected: [], missing: [], passed: false });
    expect(meetsBar(summarize("managed", [...fourOfFive, writer]))).toBe(false);
  });
});

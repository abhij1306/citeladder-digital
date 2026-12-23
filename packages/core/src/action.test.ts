import { describe, expect, it } from "vitest";
import { actionJsonSchema, actionSchema, type ActionInput } from "./action.ts";

const revenueTruthAction: ActionInput = {
  client_id: "demo_home_textiles",
  check: "revenue_truth",
  title: "Move ₹15,000 from Meta prospecting to Google Shopping",
  priority: "high",
  est_impact_paise_month: 3_800_000,
  impact_kind: "revenue",
  confidence: "medium",
  finding: "Meta claims 58 orders; 41 match Shopify. Shopping loses 34% of impressions to budget.",
  reasoning: ["17 claimed orders have no Shopify match in 7 days"],
  evidence: [
    { source: "sql", query: "select 1", rows: 12, snapshot: [{ campaign: "Prospecting", matched_orders: 41 }] },
    { source: "google_ads", call: "impression_share", result: { lost_budget: 0.34 } },
  ],
  proposal: {
    type: "budget_shift",
    executor: "manual_google",
    from: "meta:123",
    to: "google:456",
    amount_paise_month: 1_500_000,
  },
  measurement: {
    window_days: 14,
    metric: "matched_revenue",
    query_id: "matched_rev_by_campaign",
    params: { campaigns: ["meta:123", "google:456"] },
    guardrail: { metric: "cpa_paise", campaign: "google:456", op: ">", value: 70_000 },
  },
  fingerprint: "revenue_truth:budget_shift:meta:123>google:456",
};

function issuePaths(input: unknown): string[] {
  const result = actionSchema.safeParse(input);
  return result.success ? [] : result.error.issues.map((issue) => issue.path.join("."));
}

describe("action contract", () => {
  it("accepts the documented revenue-truth example", () => {
    expect(actionSchema.parse(revenueTruthAction)).toEqual(revenueTruthAction);
  });

  it("allows an unknown impact as null, never as zero", () => {
    expect(issuePaths({ ...revenueTruthAction, est_impact_paise_month: null })).toEqual([]);
    expect(issuePaths({ ...revenueTruthAction, est_impact_paise_month: 12.5 })).toEqual(["est_impact_paise_month"]);
  });

  it("rejects a bad client slug and unknown check", () => {
    expect(issuePaths({ ...revenueTruthAction, client_id: "Demo-Client", check: "seo" })).toEqual([
      "client_id",
      "check",
    ]);
  });

  it("rejects a launch that lists one ad set twice", () => {
    const adSet = (ad_set: string, item: string) => ({ campaign: "meta:1", ad_set, name: null, items: [item] });
    const [one, two] = ["0a5d1b8e-1111-4c55-8f3e-2a8d4f1c7e90", "0a5d1b8e-2222-4c55-8f3e-2a8d4f1c7e90"] as const;
    const launch = (ad_sets: readonly unknown[]) => ({
      ...revenueTruthAction,
      proposal: { type: "launch_ads", executor: "meta_mcp", draft_id: one, ad_sets },
    });
    expect(issuePaths(launch([adSet("meta:2", one), adSet("meta:3", two)]))).toEqual([]);
    expect(issuePaths(launch([adSet("meta:2", one), adSet("meta:2", two)]))).toEqual(["proposal.ad_sets"]);
  });

  it("rejects an executor the proposal type cannot use", () => {
    const proposal = { ...revenueTruthAction.proposal, executor: "listmonk" };
    expect(issuePaths({ ...revenueTruthAction, proposal })).toEqual(["proposal.executor"]);
  });

  it("requires the fields of each proposal type", () => {
    const proposal = { type: "create_flow", executor: "n8n_flow", segment_id: "seg_1" };
    expect(issuePaths({ ...revenueTruthAction, proposal })).toEqual(["proposal.template"]);
  });

  it("rejects proposals that change nothing", () => {
    const shift = { ...revenueTruthAction.proposal, to: "meta:123" };
    const price = { type: "fix_price", executor: "manual_other", product_id: "p1", current_paise: 1, target_paise: 1 };
    const bid = { type: "bid_change", executor: "manual_google", target: "kw:1", change_pct: 0 };
    expect(issuePaths({ ...revenueTruthAction, proposal: shift })).toEqual(["proposal.to"]);
    expect(issuePaths({ ...revenueTruthAction, proposal: price })).toEqual(["proposal.target_paise"]);
    expect(issuePaths({ ...revenueTruthAction, proposal: bid })).toEqual(["proposal.change_pct"]);
  });

  it("accepts a brief proposal with no executor work", () => {
    const proposal = { type: "content_brief", executor: "none", topic: "cotton bedsheets", brief: "Answer GSM" };
    expect(issuePaths({ ...revenueTruthAction, proposal })).toEqual([]);
  });

  it("requires evidence and reasoning", () => {
    expect(issuePaths({ ...revenueTruthAction, evidence: [], reasoning: [] })).toEqual(["reasoning", "evidence"]);
  });

  it("rejects evidence from an unknown source", () => {
    const evidence = [{ source: "tiktok", call: "x", result: {} }];
    expect(issuePaths({ ...revenueTruthAction, evidence })).toEqual(["evidence.0.source"]);
  });

  it("bounds the fingerprint in bytes", () => {
    expect(issuePaths({ ...revenueTruthAction, fingerprint: "₹".repeat(100) })).toEqual(["fingerprint"]);
  });

  it("bounds the measurement window", () => {
    const measurement = { ...revenueTruthAction.measurement, window_days: 365 };
    expect(issuePaths({ ...revenueTruthAction, measurement })).toEqual(["measurement.window_days"]);
  });
});

describe("action JSON Schema", () => {
  const schema = actionJsonSchema();

  it("lists every required top-level field", () => {
    expect(schema).toMatchObject({ type: "object" });
    expect(schema["required"]).toEqual(Object.keys(revenueTruthAction));
  });

  it("describes proposals as one variant per type", () => {
    const properties = schema["properties"];
    expect(properties).toMatchObject({ proposal: { oneOf: expect.any(Array) } });
    expect(JSON.stringify(properties)).toContain('"const":"budget_shift"');
  });
});

import type { SkillFinding, SkillInputs } from "@citeladder/core";
import { describe, expect, it } from "vitest";
import { actionLook, choiceNames, evidenceItems, findingSources, inputsSummary, runTime, skillCost } from "./skills";
import { NOT_SENT, refusalText } from "./skill-run";

const names = choiceNames({
  campaigns: [{ ref: "meta:120000001001", name: "AC blankets, summer prospecting", platform: "meta" }],
  products: [{ id: "8000000109", title: "ZOLA Natural Melange set" }],
});

const inputs: SkillInputs = {
  fields: [
    { kind: "campaign", key: "campaign", label: "Campaign", platform: "meta" },
    { kind: "period_days", key: "period_days", label: "Period (days)", default: 14 },
    { kind: "product", key: "product", label: "Product" },
    { kind: "url", key: "url", label: "Product URL" },
    { kind: "month", key: "month", label: "Month" },
    { kind: "account", key: "account", label: "Google Ads account", platform: "google" },
  ],
};

const sql = (query: string, rows: number) => ({ source: "sql" as const, query, rows, snapshot: [] });

describe("skill run view", () => {
  it("names each input as the marketer chose it, with readable defaults", () => {
    expect(
      inputsSummary(
        inputs,
        {
          campaign: "meta:120000001001",
          period_days: 7,
          product: "8000000109",
          url: null,
          month: "2026-11",
          account: null,
        },
        names,
      ),
    ).toBe(
      "Campaign: AC blankets, summer prospecting · Period (days): 7 days · Product: ZOLA Natural Melange set · Product URL: Top 20 by spend · Month: Nov 2026 · Google Ads account: Connected account",
    );
    expect(inputsSummary(inputs, { campaign: "all", month: null }, names)).toContain(
      "Campaign: All campaigns · Period (days): 14 days",
    );
    expect(inputsSummary({ fields: [] }, {}, names)).toBe("No inputs");
  });

  it("shows run time only for a finished run", () => {
    const startedAt = new Date("2026-12-04T06:00:00Z");
    expect(runTime({ startedAt, finishedAt: new Date("2026-12-04T06:02:14Z") })).toEqual({
      kind: "shown",
      text: "2 min 14 s",
    });
    expect(runTime({ startedAt, finishedAt: new Date("2026-12-04T06:00:48Z") })).toEqual({
      kind: "shown",
      text: "48 s",
    });
    expect(runTime({ startedAt, finishedAt: null })).toEqual({ kind: "absent", reason: "not_applicable" });
  });

  it("turns agent cost in dollar micros into rupees at the configured rate", () => {
    expect(skillCost(1_000_000, 90)).toBe("₹90");
    expect(skillCost(0, 90)).toBe("₹0");
  });

  it("lists each query or platform read once across findings", () => {
    const second: SkillFinding = {
      title: "B",
      detail: "b",
      evidence: [sql("select 1", 2), { source: "google_ads", call: "google_ads.search_terms", result: {} }],
    };
    const findings: SkillFinding[] = [{ title: "A", detail: "a", evidence: [sql("select 1", 2)] }, second];
    expect(evidenceItems(findings)).toEqual([
      { key: "sql:select 1", source: "Warehouse query (2 rows)", detail: "select 1" },
      { key: "google_ads:google_ads.search_terms", source: "Google Ads MCP", detail: "google_ads.search_terms" },
    ]);
    expect(findingSources(second)).toBe("Warehouse query, Google Ads MCP");
  });

  it("labels a raised Action's status and falls back for an unknown one", () => {
    expect(actionLook("to_review")).toEqual({ tone: "neutral", word: "To review" });
    expect(actionLook("something_else")).toEqual({ tone: "neutral", word: "Unknown" });
  });
});

describe("refusalText", () => {
  it("names the server's reason for not starting a run", () => {
    expect(refusalText(undefined)).toBe(NOT_SENT);
    expect(refusalText({ error: { code: "unavailable", fields: [] } })).toBe(
      "The job queue did not answer, so nothing was queued. Try again in a minute.",
    );
    expect(
      refusalText({ error: { code: "conflict" }, refused: { reason: "daily_cap", message: "Cap reached." } }),
    ).toBe("Cap reached.");
  });
});

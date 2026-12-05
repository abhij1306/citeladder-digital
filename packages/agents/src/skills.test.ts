import { LIMITS, skillInputValuesSchema } from "@citeladder/core";
import { describe, expect, it } from "vitest";
import { reportProblems } from "./harness.ts";
import {
  catalogSkillScripts,
  loadSkillCatalog,
  scenarioProblems,
  skillToolsSchema,
  type SkillScenario,
} from "./skills.ts";

const catalog = await loadSkillCatalog();
const skills = [...catalog.values()];

const termsEvidence = {
  source: "google_ads",
  call: "google_ads.search_terms",
  result: { total_rows: 3, terms: [{ search_term: "knitted bed cover", spend_paise: 35270, conversions: 0 }] },
};

describe("skill catalog", () => {
  it("installs the first set and the channel mix skill as folders", () => {
    expect([...catalog.keys()]).toEqual([
      "campaign_post_mortem",
      "channel_mix",
      "client_month_report",
      "keyword_audit",
      "landing_page_check",
      "product_deep_dive",
      "search_term_waste",
    ]);
  });

  it("keeps the report-only skills free of Actions and every other positive scenario raising one", () => {
    for (const skill of skills) {
      const raised = skill.scenarios.flatMap((scenario) => scenario.expected_fingerprints);
      expect(raised.length > 0).toBe(skill.meta.raises_actions);
    }
    expect(catalog.get("client_month_report")?.meta.raises_actions).toBe(false);
    expect(catalog.get("channel_mix")?.meta.raises_actions).toBe(false);
  });

  it("refuses scenarios that do not match whether the skill raises Actions", () => {
    const base = { description: "d", mocks: "demo", as_of: "2026-12-01", decline_reasons: [], fixture: [], calls: [] };
    const report = { answer: "a", findings: [], caveats: [] };
    const quiet: SkillScenario = {
      ...base,
      kind: "positive",
      name: "positive",
      inputs: {},
      report,
      actions: [],
      expected_fingerprints: [],
    };
    const loud: SkillScenario = { ...quiet, name: "loud", actions: [{}], expected_fingerprints: ["x"] };
    expect(scenarioProblems(true, [quiet])).toEqual([
      "needs a negative scenario",
      "positive must raise an Action and name its fingerprint",
    ]);
    expect(scenarioProblems(false, [loud])).toEqual([
      "needs a negative scenario",
      "loud raises Actions, but the skill raises none",
    ]);
  });

  it.each(skills)("$key has a positive and a negative scenario whose inputs parse", (skill) => {
    expect([...new Set(skill.scenarios.map((scenario) => scenario.kind))].toSorted()).toEqual(["negative", "positive"]);
    for (const scenario of skill.scenarios) {
      expect(skillInputValuesSchema(skill.inputs).safeParse(scenario.inputs).success).toBe(true);
    }
  });

  it.each(skills)("$key binds actions.create only when it raises Actions, within the run time limit", (skill) => {
    expect(skill.tools.tools.includes("actions.create")).toBe(skill.meta.raises_actions);
    expect(skill.budget.max_run_seconds).toBeLessThanOrEqual(LIMITS.skillRunSeconds);
    expect(skill.instructions).not.toMatch(/\{\{/);
  });

  it("refuses a skill whose tools include a platform write", () => {
    const parsed = skillToolsSchema.safeParse({
      servers: ["meta_ads", "actions"],
      tools: ["meta_ads.update_budget", "actions.create"],
    });
    expect(parsed.success).toBe(false);
    const write = skillToolsSchema.safeParse({ servers: ["actions"], tools: ["actions.create", "actions.approve"] });
    expect(write.success).toBe(false);
  });

  it("scripts the positive scenario for the demo client and the negative one for others", () => {
    const scripts = catalogSkillScripts(catalog, (clientId) => clientId === "demo_home_textiles");
    const base = { runId: "00000000-0000-4000-8000-000000000000", instructions: "x", tokenBudget: 1, maxRunSeconds: 1 };
    const run = { ...base, skillKey: "search_term_waste", tools: [], allowedTools: ["sql.query"], context: {} };
    expect(scripts({ ...run, clientId: "demo_home_textiles" })?.actions).toHaveLength(1);
    expect(scripts({ ...run, clientId: "other_client" })?.actions).toHaveLength(0);
    expect(scripts({ ...run, clientId: "demo_home_textiles", skillKey: "unknown_skill" })).toBeUndefined();
  });
});

describe("report figures", () => {
  it("accepts a report whose figures are all in its evidence", () => {
    const report = {
      answer: "3 terms had 0 conversions; knitted bed cover spent ₹352.70.",
      findings: [
        { title: "knitted bed cover", detail: "Spent ₹352.70 with 0 conversions.", evidence: [termsEvidence] },
      ],
      caveats: [],
    };
    expect(reportProblems(JSON.stringify(report), undefined)).toEqual([]);
  });

  it("fails a report figure that no evidence holds", () => {
    const report = {
      answer: "3 terms wasted ₹1,049.59.",
      findings: [{ title: "knitted bed cover", detail: "Spent ₹400 with 0 conversions.", evidence: [termsEvidence] }],
      caveats: [],
    };
    expect(reportProblems(JSON.stringify(report), undefined)).toEqual([
      'answer says "₹1,049.59", which no evidence holds',
      'finding 0 says "₹400", which its evidence does not hold',
    ]);
  });

  it("fails a run that ends without the fixed report shape", () => {
    expect(reportProblems(null, undefined)).toEqual(["the run ended without a report"]);
    expect(reportProblems("Here is my report", undefined)[0]).toContain("does not match the fixed shape");
  });
});

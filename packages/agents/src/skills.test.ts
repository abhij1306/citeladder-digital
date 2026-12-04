import { LIMITS, skillInputValuesSchema } from "@citeladder/core";
import { describe, expect, it } from "vitest";
import { reportProblems } from "./harness.ts";
import { catalogSkillScripts, loadSkillCatalog, skillToolsSchema } from "./skills.ts";

const catalog = await loadSkillCatalog();
const skills = [...catalog.values()];

const termsEvidence = {
  source: "google_ads",
  call: "google_ads.search_terms",
  result: { total_rows: 3, terms: [{ search_term: "knitted bed cover", spend_paise: 35270, conversions: 0 }] },
};

describe("skill catalog", () => {
  it("installs Keyword audit and Search-term waste as folders", () => {
    expect([...catalog.keys()]).toEqual(["keyword_audit", "search_term_waste"]);
  });

  it.each(skills)("$key has a positive and a negative scenario whose inputs parse", (skill) => {
    expect(skill.scenarios.map((scenario) => scenario.kind).toSorted()).toEqual(["negative", "positive"]);
    for (const scenario of skill.scenarios) {
      expect(skillInputValuesSchema(skill.inputs).safeParse(scenario.inputs).success).toBe(true);
    }
  });

  it.each(skills)("$key binds read tools plus actions.create only, within the run time limit", (skill) => {
    expect(skill.tools.tools).toContain("actions.create");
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
      findings: [{ title: "knitted bed cover", detail: "Spent ₹352.70 with 0 conversions.", evidence: [termsEvidence] }],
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

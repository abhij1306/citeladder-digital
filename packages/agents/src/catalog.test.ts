import { existsSync } from "node:fs";
import { join } from "node:path";
import { CHECK_DEFAULTS } from "@citeladder/core";
import { describe, expect, it } from "vitest";
import {
  installedChecks,
  loadCheck,
  MEASUREMENT_QUERIES_DIR,
  placeholdersIn,
  renderInstructions,
  UnknownPlaceholderError,
  type CheckDefinition,
} from "./catalog.ts";

const keys = await installedChecks();
const checks: readonly CheckDefinition[] = await Promise.all(keys.map((key) => loadCheck(key)));

const PR_09_CHECKS = ["revenue_truth", "profit_by_product", "feed_audit", "paid_vs_ai_answers", "creative_fatigue"];
const REQUIRED_SECTIONS = [
  "## Role",
  "## Data",
  "## Method",
  "## Thresholds",
  "## A good Action",
  "## Never",
  "## Output",
];

describe("check catalog", () => {
  it("installs the revenue, product, feed, paid-vs-AI and creative checks", () => {
    expect(keys).toEqual(expect.arrayContaining(PR_09_CHECKS));
  });

  describe.each(checks.map((check) => [check.key, check] as const))("%s", (key, check) => {
    it("keeps defaults.json equal to the defaults new clients get", () => {
      const defaults = CHECK_DEFAULTS[key];
      expect(check.defaults).toEqual({
        schedule_cron: defaults.scheduleCron,
        token_budget: defaults.tokenBudget,
        thresholds: defaults.thresholds,
      });
    });

    it("has every instruction section and uses every threshold", () => {
      for (const section of REQUIRED_SECTIONS) expect(check.instructions).toContain(section);
      expect([...placeholdersIn(check.instructions)].toSorted()).toEqual(
        [...Object.keys(check.defaults.thresholds), "decline_reasons"].toSorted(),
      );
    });

    it("renders with its thresholds and the client's last decline reasons", () => {
      const rendered = renderInstructions(check.instructions, {
        thresholds: check.defaults.thresholds,
        declineReasons: ["Budget is locked\nuntil Diwali"],
      });
      expect(rendered).not.toMatch(/\{\{/);
      expect(rendered).toContain("- Budget is locked until Diwali");
    });

    it("ships a positive and a negative scenario", () => {
      expect(check.scenarios.map((scenario) => scenario.kind)).toEqual(
        expect.arrayContaining(["positive", "negative"]),
      );
    });

    it("scripts only the tools it declares and expects exactly the fingerprints it raises", () => {
      for (const scenario of check.scenarios) {
        for (const call of scenario.calls) {
          expect(check.tools.tools).toContain(call.tool);
          expect(check.tools.servers).toContain(call.server);
        }
        const raised = scenario.actions.map((action) => action["fingerprint"]);
        expect(raised.toSorted()).toEqual(scenario.expected_fingerprints.toSorted());
        for (const fingerprint of scenario.expected_fingerprints) expect(fingerprint.startsWith(`${key}:`)).toBe(true);
      }
    });

    it("measures every scripted Action with an installed measurement query", () => {
      for (const action of check.scenarios.flatMap((scenario) => scenario.actions)) {
        const measurement = action["measurement"];
        const queryId =
          typeof measurement === "object" && measurement !== null ? Reflect.get(measurement, "query_id") : "";
        expect(existsSync(join(MEASUREMENT_QUERIES_DIR, `${String(queryId)}.sql`))).toBe(true);
      }
    });
  });
});

describe("renderInstructions", () => {
  it("refuses a placeholder that is not a threshold", () => {
    expect(() => renderInstructions("Over {{unknown_limit}} days", { thresholds: {}, declineReasons: [] })).toThrow(
      UnknownPlaceholderError,
    );
  });

  it("says so when no decline reasons are recorded and keeps only the last ten", () => {
    expect(renderInstructions("{{decline_reasons}}", { thresholds: {}, declineReasons: [] })).toBe("- (none recorded)");
    const reasons = Array.from({ length: 12 }, (_, index) => `reason ${index}`);
    expect(
      renderInstructions("{{decline_reasons}}", { thresholds: {}, declineReasons: reasons }).split("\n"),
    ).toHaveLength(10);
  });
});

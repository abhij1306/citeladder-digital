import type { RuntimeKind, ScenarioOutcome } from "./harness.ts";

export const LIVE_RECALL_BAR = 0.8;
const MICROS_PER_USD = 1_000_000;

export type EvalSummary = {
  readonly runtime: RuntimeKind;
  readonly scenarios: number;
  readonly passed: number;
  readonly expected: number;
  readonly found: number;
  readonly recall: number;
  readonly rejections: number;
  readonly falsePositives: number;
  readonly failedRuns: number;
  readonly overBudget: number;
  readonly failedWriters: number;
  readonly costUsdMicros: number;
};

export function summarize(runtime: RuntimeKind, outcomes: readonly ScenarioOutcome[]): EvalSummary {
  const expected = outcomes.reduce((sum, outcome) => sum + outcome.expected.length, 0);
  const found = outcomes.reduce((sum, outcome) => sum + outcome.expected.length - outcome.missing.length, 0);
  return {
    runtime,
    scenarios: outcomes.length,
    passed: outcomes.filter((outcome) => outcome.passed).length,
    expected,
    found,
    recall: expected === 0 ? 1 : found / expected,
    rejections: outcomes.reduce((sum, outcome) => sum + outcome.rejections, 0),
    falsePositives: outcomes
      .filter((outcome) => outcome.kind === "negative")
      .reduce((sum, outcome) => sum + outcome.found.length, 0),
    failedRuns: outcomes.filter((outcome) => outcome.status === "failed").length,
    overBudget: outcomes.filter((outcome) => outcome.status === "budget_stopped").length,
    failedWriters: outcomes.filter((outcome) => outcome.check.startsWith("writer:") && !outcome.passed).length,
    costUsdMicros: outcomes.reduce((sum, outcome) => sum + outcome.costUsdMicros, 0),
  };
}

export function meetsBar(summary: EvalSummary): boolean {
  switch (summary.runtime) {
    case "fake":
      return summary.scenarios > 0 && summary.passed === summary.scenarios;
    case "managed":
      return (
        summary.scenarios > 0 &&
        summary.recall >= LIVE_RECALL_BAR &&
        summary.rejections === 0 &&
        summary.falsePositives === 0 &&
        summary.failedRuns === 0 &&
        summary.overBudget === 0 &&
        summary.failedWriters === 0
      );
    default: {
      const unreachable: never = summary.runtime;
      return unreachable;
    }
  }
}

function percent(part: number, whole: number): string {
  return whole === 0 ? "n/a" : `${Math.round((part / whole) * 1000) / 10}%`;
}

function list(values: readonly string[]): string {
  return values.length === 0 ? "-" : values.map((value) => `\`${value}\``).join("<br>");
}

function row(outcome: ScenarioOutcome): string {
  return [
    outcome.check,
    outcome.scenario,
    outcome.kind,
    outcome.status,
    `${outcome.expected.length - outcome.missing.length}/${outcome.expected.length}`,
    list(outcome.unexpected),
    outcome.rejections,
    `${outcome.tokens} / ${outcome.tokenBudget}`,
    outcome.passed ? "pass" : `fail: ${outcome.problems.join("; ") || "fingerprints differ"}`,
  ].join(" | ");
}

export function formatReport(summary: EvalSummary, outcomes: readonly ScenarioOutcome[]): string {
  return [
    `Runtime: ${summary.runtime}`,
    `Scenarios passed: ${summary.passed}/${summary.scenarios} (${percent(summary.passed, summary.scenarios)})`,
    `Expected fingerprints found: ${summary.found}/${summary.expected} (${percent(summary.found, summary.expected)})`,
    `Contract rejections: ${summary.rejections}; Actions in negative scenarios: ${summary.falsePositives}`,
    `Runs failed: ${summary.failedRuns}; stopped at budget: ${summary.overBudget}`,
    `Cost: $${(summary.costUsdMicros / MICROS_PER_USD).toFixed(2)}`,
    `Bar met: ${meetsBar(summary) ? "yes" : "no"}`,
    "",
    "| Check | Scenario | Kind | Status | Found | Unexpected | Rejections | Tokens / budget | Result |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ...outcomes.map((outcome) => `| ${row(outcome)} |`),
    "",
  ].join("\n");
}

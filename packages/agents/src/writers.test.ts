import { createFakeRuntime, fakeAdWriterScript } from "@citeladder/agent-runtime";
import { describe, expect, it } from "vitest";
import { fakeWriterRuntime, loadWriterScenarios, runWriterScenario } from "./writers.ts";

const SECRET = "test-only-run-token-secret-0123456789abcdef";

describe("writer scenarios", () => {
  it("covers ad copy, image prompts and creator scripts and passes on the fake runtime", async () => {
    const scenarios = await loadWriterScenarios();
    expect(scenarios.map((scenario) => `${scenario.task}/${scenario.name}`)).toEqual([
      "ad_copy/cool_quilts",
      "ad_prompt/balcony_light",
      "creator_script/winter_quilt",
    ]);
    const outcomes = await Promise.all(
      scenarios.map((scenario) =>
        runWriterScenario(fakeWriterRuntime(SECRET)(), { scenario, clientId: "demo_home_textiles" }),
      ),
    );
    expect(outcomes.map((outcome) => [outcome.check, outcome.status, outcome.passed, outcome.problems])).toEqual([
      ["writer:ad_copy", "ok", true, []],
      ["writer:ad_prompt", "ok", true, []],
      ["writer:creator_script", "ok", true, []],
    ]);
    expect(outcomes.every((outcome) => outcome.tokens > 0 && outcome.tokens <= outcome.tokenBudget)).toBe(true);
  });

  it("fails a prompt that names a competitor and a run with no answer", async () => {
    const [, prompt] = await loadWriterScenarios();
    if (prompt === undefined) throw new Error("the prompt scenario is missing");
    const naming = createFakeRuntime({
      secret: SECRET,
      scripts: () => undefined,
      writerScripts: (input) =>
        input.task === "ad_prompt"
          ? { prompt: "Sheets styled like the Rival Linen Co catalogue" }
          : fakeAdWriterScript(input),
    });
    const named = await runWriterScenario(naming, { scenario: prompt, clientId: "demo_home_textiles" });
    expect([named.passed, named.problems]).toEqual([
      false,
      ["names a competitor: Sheets styled like the Rival Linen Co catalogue"],
    ]);
    const silent = createFakeRuntime({ secret: SECRET, scripts: () => undefined });
    const failed = await runWriterScenario(silent, { scenario: prompt, clientId: "demo_home_textiles" });
    expect([failed.status, failed.passed]).toEqual(["failed", false]);
  });
});

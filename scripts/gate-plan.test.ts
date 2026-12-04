import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseOverrides, parsePlanGates, resolveGate } from "./gate-plan.ts";

const plan = [
  "| ID | Task | Builder | Depends | Docs | Scope | Gate |",
  "| --- | --- | --- | --- | --- | --- | --- |",
  "| T001 | Scaffold | infra | — | 01 | workspace | `pnpm lint && pnpm test` |",
  "| T005 | UI | frontend | T001 | 04 | theme | `pnpm --filter ui test` + a demo route renders |",
  "| T009 | Pipes | infra | — | 01 | a \\| b | `echo a \\| cat` |",
  "| PR-01 | `pr/01-foundation` | T001, T002 | infra | — |",
].join("\n");

const noOverrides = new Map<string, string>();

describe("gate resolution", () => {
  it("runs a gate that is a single command", () => {
    expect(resolveGate("T001", { plan: parsePlanGates(plan), overrides: noOverrides })).toEqual({
      kind: "command",
      taskId: "T001",
      command: "pnpm lint && pnpm test",
    });
  });

  it("keeps escaped pipes inside a command", () => {
    expect(resolveGate("T009", { plan: parsePlanGates(plan), overrides: noOverrides })).toEqual({
      kind: "command",
      taskId: "T009",
      command: "echo a | cat",
    });
  });

  it("reports a gate written as prose", () => {
    expect(resolveGate("T005", { plan: parsePlanGates(plan), overrides: noOverrides })).toEqual({
      kind: "descriptive",
      taskId: "T005",
      text: "`pnpm --filter ui test` + a demo route renders",
    });
  });

  it("prefers an override command over the plan text", () => {
    const overrides = parseOverrides('{ "T005": "pnpm --filter @citeladder/ui test" }');
    expect(resolveGate("T005", { plan: parsePlanGates(plan), overrides })).toEqual({
      kind: "command",
      taskId: "T005",
      command: "pnpm --filter @citeladder/ui test",
    });
  });

  it("reports a task that is not in the plan", () => {
    expect(resolveGate("T999", { plan: parsePlanGates(plan), overrides: noOverrides })).toEqual({
      kind: "unknown",
      taskId: "T999",
    });
  });

  it("ignores an override for a task that is not in the plan", () => {
    const overrides = parseOverrides('{ "T998": "pnpm test" }');
    expect(resolveGate("T998", { plan: parsePlanGates(plan), overrides })).toEqual({
      kind: "unknown",
      taskId: "T998",
    });
  });

  it("refuses overrides keyed by something other than a task id", () => {
    expect(() => parseOverrides('{ "PR-01": "pnpm test" }')).toThrow();
  });

  it("reads the foundation gates from the real plan", () => {
    const real = parsePlanGates(readFileSync(join(import.meta.dirname, "../docs/10-plan.md"), "utf8"));
    expect(resolveGate("T002", { plan: real, overrides: noOverrides })).toEqual({
      kind: "command",
      taskId: "T002",
      command: "pnpm stack:up && curl -fs localhost:4010/health",
    });
  });
});

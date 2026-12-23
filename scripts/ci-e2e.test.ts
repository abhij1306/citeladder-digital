import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(import.meta.dirname, "..");
const SHARD = "${{ matrix.shard }}";
const LIST_TIMEOUT_MS = 120_000;

function listTests(args: readonly string[]): string[] {
  const result = spawnSync("pnpm", ["exec", "playwright", "test", ...args, "--list"], { cwd: root, encoding: "utf8" });
  if (result.status !== 0) throw new Error(result.stderr || result.stdout);
  return result.stdout
    .split("\n")
    .filter((line) => line.includes(" › "))
    .map((line) => line.trim());
}

function shardedArgs(args: string): string[] {
  const count = /--shard=\$\{\{ matrix\.shard \}\}\/(\d+)/.exec(args)?.[1];
  if (count === undefined) return [args];
  return Array.from({ length: Number(count) }, (_, index) => args.replace(SHARD, String(index + 1)));
}

function ciRuns(): string[][] {
  const workflow = readFileSync(join(root, ".github/workflows/ci.yml"), "utf8");
  return [...workflow.matchAll(/run: pnpm exec playwright test (.+)$/gm)]
    .map((match) => match[1] ?? "")
    .flatMap((args) => shardedArgs(args))
    .map((args) => args.split(" "));
}

describe("the e2e jobs in ci.yml", () => {
  it("run every unsharded command in one matrix job only", () => {
    const workflow = readFileSync(join(root, ".github/workflows/ci.yml"), "utf8");
    const steps = workflow.split(/^ {6}- /m).filter((step) => step.includes("exec playwright test"));
    const unsharded = steps.filter((step) => !step.includes(SHARD));
    expect(unsharded.length).toBeGreaterThan(0);
    expect(unsharded.filter((step) => !/^ {8}if: \$\{\{ matrix\.shard == \d+ \}\}$/m.test(step))).toEqual([]);
  });

  it(
    "run every Playwright test exactly once",
    () => {
      const runs = ciRuns();
      expect(runs.length).toBeGreaterThan(1);
      expect(runs.flatMap(listTests).toSorted()).toEqual(listTests([]).toSorted());
    },
    LIST_TIMEOUT_MS,
  );
});

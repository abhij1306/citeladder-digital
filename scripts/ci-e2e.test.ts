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

function ciRuns(): string[][] {
  const workflow = readFileSync(join(root, ".github/workflows/ci.yml"), "utf8");
  const shards = (/^ {8}shard: \[([\d, ]+)\]$/m.exec(workflow)?.[1] ?? "").split(",").map((shard) => shard.trim());
  return [...workflow.matchAll(/run: pnpm exec playwright test (.+)$/gm)]
    .map((match) => match[1] ?? "")
    .flatMap((args) => (args.includes(SHARD) ? shards.map((shard) => args.replace(SHARD, shard)) : [args]))
    .map((args) => args.split(" "));
}

describe("the e2e jobs in ci.yml", () => {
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

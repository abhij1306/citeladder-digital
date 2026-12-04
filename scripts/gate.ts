import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseOverrides, parsePlanGates, resolveGate, type Gate } from "./gate-plan.ts";

const root = join(import.meta.dirname, "..");
const overridesFile = "scripts/gates.json";

function fail(message: string, code: number): never {
  process.stderr.write(`${message}\n`);
  process.exit(code);
}

function run(gate: Gate): never {
  switch (gate.kind) {
    case "command": {
      process.stdout.write(`gate ${gate.taskId}: ${gate.command}\n`);
      const result = spawnSync(gate.command, { cwd: root, shell: true, stdio: "inherit" });
      return process.exit(result.status ?? 1);
    }
    case "descriptive":
      return fail(
        `gate ${gate.taskId} is descriptive: "${gate.text}". Add its command to ${overridesFile} under "${gate.taskId}".`,
        2,
      );
    case "unknown":
      return fail(`no task ${gate.taskId} in docs/10-plan.md`, 2);
    default: {
      const unreachable: never = gate;
      return unreachable;
    }
  }
}

const taskId = process.argv.slice(2).find((arg) => arg !== "--");
if (taskId === undefined) fail("usage: pnpm gate <task-id>", 2);

run(
  resolveGate(taskId, {
    plan: parsePlanGates(readFileSync(join(root, "docs/10-plan.md"), "utf8")),
    overrides: parseOverrides(readFileSync(join(root, overridesFile), "utf8")),
  }),
);

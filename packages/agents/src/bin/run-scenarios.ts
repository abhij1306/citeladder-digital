import { randomBytes } from "node:crypto";
import { parseArgs } from "node:util";
import { createRuntime, mcpServerUrls } from "@citeladder/agent-runtime";
import { createLogger, type CheckKey } from "@citeladder/core";
import { testDatabaseUrl } from "@citeladder/db/testing";
import { z } from "zod";
import { installedChecks, loadCheck } from "../catalog.ts";
import { installedSkills, loadSkill } from "../skills.ts";
import { runEval, type EvalOptions } from "../harness.ts";
import { formatReport, meetsBar, summarize } from "../report.ts";
import { loadWriterScenarios } from "../writers.ts";

const { values } = parseArgs({
  options: {
    live: { type: "boolean", default: false },
    check: { type: "string", multiple: true, default: [] },
    skill: { type: "string", multiple: true, default: [] },
  },
});

const optionalText = z.string().trim().min(1).optional().catch(undefined);
const port = z.coerce.number().int().nonnegative().default(0);
const env = z
  .object({
    AGENT_RUNTIME: optionalText,
    ANTHROPIC_API_KEY: optionalText,
    MCP_RUN_TOKEN_SECRET: z.string().min(32).optional().catch(undefined),
    ACTIONS_MCP_URL: optionalText,
    WAREHOUSE_MCP_URL: optionalText,
    MOCKS_BASE_URL: optionalText,
    ACTIONS_MCP_PORT: port,
    WAREHOUSE_MCP_PORT: port,
    MOCKS_PORT: port,
  })
  .parse(process.env);

const out = (text: string) => process.stdout.write(`${text}\n`);
const logger = createLogger("eval", (line) => {
  if (line.includes('"level":"error"')) process.stderr.write(`${line}\n`);
});

const live = values.live || env.AGENT_RUNTIME === "managed";
const secret = env.MCP_RUN_TOKEN_SECRET ?? randomBytes(32).toString("hex");

function liveProblem(): string | undefined {
  if (env.ANTHROPIC_API_KEY === undefined) return "skipped: no key (ANTHROPIC_API_KEY is not set)";
  const missing = [
    ["ACTIONS_MCP_URL", env.ACTIONS_MCP_URL],
    ["WAREHOUSE_MCP_URL", env.WAREHOUSE_MCP_URL],
    ["MOCKS_BASE_URL", env.MOCKS_BASE_URL],
    ["ACTIONS_MCP_PORT", env.ACTIONS_MCP_PORT || undefined],
    ["WAREHOUSE_MCP_PORT", env.WAREHOUSE_MCP_PORT || undefined],
    ["MOCKS_PORT", env.MOCKS_PORT || undefined],
  ].flatMap(([name, value]) => (value === undefined ? [name] : []));
  if (missing.length === 0) return undefined;
  return `skipped: the managed runtime reaches this machine's servers through public URLs; set ${missing.join(", ")} (each URL forwarding to its port here)`;
}

function liveOptions(apiKey: string): Partial<EvalOptions> {
  const runtime = createRuntime({
    env: { ...process.env, AGENT_RUNTIME: "managed", ANTHROPIC_API_KEY: apiKey, MCP_RUN_TOKEN_SECRET: secret },
    logger,
    fakeScripts: () => undefined,
  });
  return {
    runtime: "managed",
    forScenario: () => ({ runtime, transcript: () => undefined }),
    forSkillScenario: () => ({ runtime, transcript: () => undefined }),
    forWriterScenario: () => runtime,
    publicUrls: mcpServerUrls(process.env),
    ports: { actions: env.ACTIONS_MCP_PORT, warehouse: env.WAREHOUSE_MCP_PORT, mocks: env.MOCKS_PORT },
  };
}

async function chosenChecks(): Promise<readonly CheckKey[] | string> {
  const installed = await installedChecks();
  const known = new Set<string>(installed);
  const unknown = values.check.filter((key) => !known.has(key));
  if (unknown.length > 0) return `not installed: ${unknown.join(", ")}; installed: ${installed.join(", ")}`;
  if (values.check.length > 0) return installed.filter((key) => values.check.includes(key));
  return values.skill.length > 0 ? [] : installed;
}

async function chosenSkills(): Promise<readonly string[] | string> {
  const installed = await installedSkills();
  const unknown = values.skill.filter((key) => !installed.includes(key));
  if (unknown.length > 0) return `skills not installed: ${unknown.join(", ")}; installed: ${installed.join(", ")}`;
  if (values.skill.length > 0) return installed.filter((key) => values.skill.includes(key));
  return values.check.length > 0 ? [] : installed;
}

const adminUrl = testDatabaseUrl();
const keys = await chosenChecks();
const skillKeys = await chosenSkills();
const skipped = live ? liveProblem() : undefined;

if (typeof keys === "string" || typeof skillKeys === "string") {
  out(typeof keys === "string" ? keys : String(skillKeys));
  process.exitCode = 1;
} else if (skipped !== undefined) {
  out(`Runtime: managed\nLive eval ${skipped}.`);
} else if (adminUrl === undefined) {
  out("Set DATABASE_URL or TEST_DATABASE_URL to a Postgres the eval can create a database in.");
  process.exitCode = 1;
} else {
  const filtered = values.check.length > 0 || values.skill.length > 0;
  const [checks, skills, writers] = await Promise.all([
    Promise.all(keys.map((key) => loadCheck(key))),
    Promise.all(skillKeys.map((key) => loadSkill(key))),
    filtered ? [] : loadWriterScenarios(),
  ]);
  const options: EvalOptions = {
    adminUrl,
    secret,
    logger,
    checks,
    skills,
    writers,
    runtime: "fake",
    ...(live && env.ANTHROPIC_API_KEY !== undefined ? liveOptions(env.ANTHROPIC_API_KEY) : {}),
  };
  const outcomes = await runEval(options);
  const summary = summarize(options.runtime, outcomes);
  out(formatReport(summary, outcomes));
  process.exitCode = meetsBar(summary) ? 0 : 1;
}

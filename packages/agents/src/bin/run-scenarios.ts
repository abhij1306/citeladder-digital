import { randomBytes } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { createRuntime, mcpServerUrls } from "@citeladder/agent-runtime";
import { CHECK_KEYS, createLogger } from "@citeladder/core";
import { testDatabaseUrl } from "@citeladder/db/testing";
import { z } from "zod";
import { installedChecks, loadCheck } from "../catalog.ts";
import { runEval, type EvalOptions } from "../harness.ts";
import { formatReport, meetsBar, summarize } from "../report.ts";

const { values } = parseArgs({
  options: {
    live: { type: "boolean", default: false },
    check: { type: "string", multiple: true, default: [] },
    report: { type: "string" },
  },
});

const port = z.coerce.number().int().nonnegative().default(0);
const env = z
  .object({
    ANTHROPIC_API_KEY: z.string().trim().min(1).optional().catch(undefined),
    MCP_RUN_TOKEN_SECRET: z.string().min(32).optional().catch(undefined),
    ACTIONS_MCP_PORT: port,
    WAREHOUSE_MCP_PORT: port,
    MOCKS_PORT: port,
  })
  .parse(process.env);

const out = (text: string) => process.stdout.write(`${text}\n`);
const logger = createLogger("eval", (line) => {
  if (line.includes('"level":"error"')) process.stderr.write(`${line}\n`);
});

async function emit(text: string): Promise<void> {
  out(text);
  if (values.report !== undefined) await writeFile(values.report, `${text}\n`);
}

const adminUrl = testDatabaseUrl();
const requested = z.array(z.enum(CHECK_KEYS)).parse(values.check);
const keys = requested.length > 0 ? requested : await installedChecks();
const checks = await Promise.all(keys.map((key) => loadCheck(key)));
const secret = env.MCP_RUN_TOKEN_SECRET ?? randomBytes(32).toString("hex");

function liveOptions(apiKey: string): Partial<EvalOptions> {
  const runtime = createRuntime({
    env: { ...process.env, AGENT_RUNTIME: "managed", ANTHROPIC_API_KEY: apiKey, MCP_RUN_TOKEN_SECRET: secret },
    logger,
    fakeScripts: () => undefined,
  });
  return {
    runtime: "managed",
    forScenario: () => ({ runtime, transcript: () => undefined }),
    publicUrls: mcpServerUrls(process.env),
    ports: { actions: env.ACTIONS_MCP_PORT, warehouse: env.WAREHOUSE_MCP_PORT, mocks: env.MOCKS_PORT },
  };
}

if (values.live && env.ANTHROPIC_API_KEY === undefined) {
  await emit("Runtime: managed\nLive eval skipped: no key (ANTHROPIC_API_KEY is not set).");
} else if (adminUrl === undefined) {
  out("Set DATABASE_URL or TEST_DATABASE_URL to a Postgres the eval can create a database in.");
  process.exitCode = 1;
} else {
  const options: EvalOptions = {
    adminUrl,
    secret,
    logger,
    checks,
    runtime: "fake",
    ...(values.live && env.ANTHROPIC_API_KEY !== undefined ? liveOptions(env.ANTHROPIC_API_KEY) : {}),
  };
  const outcomes = await runEval(options);
  const summary = summarize(options.runtime, outcomes);
  await emit(formatReport(summary, outcomes));
  process.exitCode = meetsBar(summary) ? 0 : 1;
}

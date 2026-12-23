import { readFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { createActionsServer, loadMeasurementQueryIds, type CreateOutcome } from "@citeladder/actions-mcp";
import {
  createFakeRuntime,
  errorMessage,
  type AgentRuntime,
  type RunCheckInput,
  type McpServerName,
  type RunResult,
  type RunSkillInput,
  type SkillRunResult,
  type TranscriptEntry,
} from "@citeladder/agent-runtime";
import {
  addDays,
  BUSINESS_MODELS,
  CHECKS_FOR,
  DEFAULT_TIMEZONE,
  measurementSchema,
  skillInputValuesSchema,
  reportJson,
  skillReportDraftSchema,
  type CheckKey,
  type Logger,
} from "@citeladder/core";
import { createClient, createUser, schema, syncSkills } from "@citeladder/db";
import { createTestDatabase, type TestDatabase } from "@citeladder/db/testing";
import { listenMcp, type RunContext } from "@citeladder/mcp-host";
import { createApp } from "@citeladder/mocks-server";
import { createWarehouse, createWarehouseServer } from "@citeladder/warehouse-mcp";
import { serve, type ServerType } from "@hono/node-server";
import { and, eq } from "drizzle-orm";
import postgres from "postgres";
import { z } from "zod";
import {
  checkContextSchema,
  MEASUREMENT_QUERIES_DIR,
  renderInstructions,
  type CheckDefinition,
  type Scenario,
} from "./catalog.ts";
import { contains, unsupportedEvidence } from "./evidence.ts";
import {
  reportFigureProblems,
  skillContextSchema,
  skillRows,
  skillScript,
  type SkillDefinition,
  type SkillScenario,
} from "./skills.ts";
import { fakeWriterRuntime, runWriterScenario, type WriterScenario } from "./writers.ts";

export type RuntimeKind = "fake" | "managed";

export type ScenarioRuntime = {
  readonly runtime: AgentRuntime;
  readonly transcript: (ref: string) => readonly TranscriptEntry[] | undefined;
};

export type ScenarioOutcome = {
  readonly check: string;
  readonly scenario: string;
  readonly kind: Scenario["kind"];
  readonly status: RunResult["status"];
  readonly expected: readonly string[];
  readonly found: readonly string[];
  readonly missing: readonly string[];
  readonly unexpected: readonly string[];
  readonly rejections: number;
  readonly problems: readonly string[];
  readonly tokens: number;
  readonly tokenBudget: number;
  readonly costUsdMicros: number;
  readonly passed: boolean;
};

export type EvalOptions = {
  readonly adminUrl: string;
  readonly secret: string;
  readonly logger: Logger;
  readonly checks: readonly CheckDefinition[];
  readonly runtime: RuntimeKind;
  readonly forScenario?: (scenario: Scenario) => ScenarioRuntime;
  readonly skills?: readonly SkillDefinition[];
  readonly forSkillScenario?: (skill: SkillDefinition, scenario: SkillScenario) => ScenarioRuntime;
  readonly writers?: readonly WriterScenario[];
  readonly forWriterScenario?: (scenario: WriterScenario) => AgentRuntime;
  readonly publicUrls?: Readonly<Record<McpServerName, string>>;
  readonly ports?: Readonly<{ actions: number; warehouse: number; mocks: number }>;
};

type Stack = {
  readonly database: TestDatabase;
  readonly sql: postgres.Sql;
  readonly urls: Readonly<Record<McpServerName, string>>;
  readonly setMocks: (scenario: string) => Promise<void>;
  readonly rejectionsIn: (runId: string) => number;
  readonly stop: () => Promise<void>;
};

const HOST = "127.0.0.1";
const NO_PORTS = { actions: 0, warehouse: 0, mocks: 0 };

function origin(server: ServerType): string {
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("server is not listening on a port");
  return `http://${HOST}:${(address satisfies AddressInfo).port}`;
}

function close(server: ServerType): Promise<void> {
  return new Promise((resolve) => server.close(() => resolve()));
}

function serveMocks(port: number) {
  const app = createApp();
  const setMocks = async (scenario: string) => {
    const response = await app.request(`/_admin/scenario/${encodeURIComponent(scenario)}`, { method: "POST" });
    if (!response.ok) throw new Error(`mock scenario ${scenario} is unknown`);
  };
  return new Promise<{ server: ServerType; setMocks: typeof setMocks }>((resolve) => {
    const server = serve({ fetch: app.fetch, port, hostname: HOST }, () => resolve({ server, setMocks }));
  });
}

async function startStack(options: EvalOptions): Promise<Stack> {
  const queryIds = await loadMeasurementQueryIds(MEASUREMENT_QUERIES_DIR);
  const database = await createTestDatabase(options.adminUrl);
  try {
    return await startServers(options, { database, queryIds });
  } catch (error) {
    await database.close();
    throw error;
  }
}

async function startServers(
  options: EvalOptions,
  base: { readonly database: TestDatabase; readonly queryIds: ReadonlySet<string> },
): Promise<Stack> {
  const { database, queryIds } = base;
  const ports = options.ports ?? NO_PORTS;
  const rejections = new Map<string, number>();
  const onCreate = (run: RunContext, outcome: CreateOutcome) => {
    if (!outcome.accepted) rejections.set(run.runId, (rejections.get(run.runId) ?? 0) + 1);
  };
  const warehouse = createWarehouse({ url: database.url, logger: options.logger });
  const [actions, warehouseServer, mocks] = await Promise.all([
    listenMcp({
      secret: options.secret,
      logger: options.logger,
      port: ports.actions,
      host: HOST,
      factory: (run) => createActionsServer({ db: database.db, queryIds, onCreate }, run),
    }),
    listenMcp({
      secret: options.secret,
      logger: options.logger,
      port: ports.warehouse,
      host: HOST,
      factory: (run) => createWarehouseServer(warehouse, run),
    }),
    serveMocks(ports.mocks),
  ]);
  const mocksOrigin = origin(mocks.server);
  const local: Record<McpServerName, string> = {
    actions: `${origin(actions)}/mcp`,
    warehouse: `${origin(warehouseServer)}/mcp`,
    google_ads: `${mocksOrigin}/mcp/google-ads`,
    meta_ads: `${mocksOrigin}/mcp/meta-ads`,
    ga4: `${mocksOrigin}/mcp/ga4`,
    citeladder: `${mocksOrigin}/mcp/citeladder`,
  };
  const sql = postgres(database.url, { max: 2, onnotice: () => undefined });
  return {
    database,
    sql,
    urls: options.publicUrls ?? local,
    setMocks: mocks.setMocks,
    rejectionsIn: (runId) => rejections.get(runId) ?? 0,
    stop: async () => {
      await Promise.all([close(actions), close(warehouseServer), close(mocks.server)]);
      await Promise.all([warehouse.close(), sql.end({ timeout: 5 })]);
      await database.close();
    },
  };
}

function applyFixtureInOneTransaction(sql: postgres.Sql, slug: string, statements: readonly string[]) {
  return sql.begin(async (tx) => {
    await tx.unsafe(`set local search_path to "c_${slug}"`);
    await statements.reduce<Promise<unknown>>(
      (previous, statement) => previous.then(() => tx.unsafe(statement)),
      Promise.resolve(),
    );
  });
}

export function fakeScenarioRuntime(secret: string) {
  return (scenario: Scenario): ScenarioRuntime => {
    const runtime = createFakeRuntime({
      secret,
      scripts: (input) => ({
        calls: scenario.calls.map((call) => ({ server: call.server, tool: call.tool, arguments: call.arguments })),
        actions: scenario.actions.map((action) => ({ ...action, client_id: input.clientId, check: input.checkKey })),
      }),
    });
    return { runtime, transcript: runtime.transcript };
  };
}

const valueRowSchema = z.object({ value: z.union([z.number(), z.string(), z.null()]) });

async function measurementProblems(
  stack: Stack,
  input: { readonly slug: string; readonly asOf: string; readonly measurement: unknown },
): Promise<readonly string[]> {
  const parsed = measurementSchema.safeParse(input.measurement);
  if (!parsed.success) return ["the stored measurement does not parse"];
  const measurement = parsed.data;
  const from = addDays(input.asOf, -measurement.window_days);
  try {
    const text = await readFile(join(MEASUREMENT_QUERIES_DIR, `${measurement.query_id}.sql`), "utf8");
    const rows = await stack.sql.begin("read only", async (tx) => {
      await tx
        .unsafe(`set local search_path to "c_${input.slug}"; set local timezone to '${DEFAULT_TIMEZONE}'`)
        .simple();
      return tx.unsafe(text, [from, input.asOf, JSON.stringify(measurement.params)]);
    });
    const [row] = rows;
    if (rows.length !== 1 || !valueRowSchema.safeParse(row).success) {
      return [`measurement query ${measurement.query_id} must return one row with a value column`];
    }
    return [];
  } catch (error) {
    return [`measurement query ${measurement.query_id} failed: ${errorMessage(error)}`];
  }
}

function scriptProblems(scenario: Scenario, transcript: readonly TranscriptEntry[]): readonly string[] {
  const reads = transcript.slice(0, scenario.calls.length);
  const expectations = scenario.calls.flatMap((call, index) =>
    call.expect === undefined || contains(reads[index]?.result, call.expect)
      ? []
      : [`call ${index} (${call.tool}) result does not contain the expected values`],
  );
  const evidence = scenario.actions.flatMap((action, index) =>
    unsupportedEvidence(action, reads).map((problem) => `action ${index}: ${problem}`),
  );
  return [...expectations, ...evidence];
}

async function runCheckOrFail(runtime: AgentRuntime, input: RunCheckInput): Promise<RunResult> {
  try {
    return await runtime.runCheck(input);
  } catch (error) {
    return {
      status: "failed",
      error: errorMessage(error),
      tokensIn: 0,
      tokensOut: 0,
      costUsdMicros: 0,
      transcriptRef: `failed:${input.runId}`,
    };
  }
}

async function prepareClient(
  stack: Stack,
  input: {
    readonly slug: string;
    readonly name: string;
    readonly scenario: Scenario;
    readonly checkKey: CheckKey;
  },
) {
  const businessModel = BUSINESS_MODELS.find((model) => CHECKS_FOR[model].includes(input.checkKey));
  await createClient(stack.database.db, {
    client: { slug: input.slug, name: input.name, businessModel },
    actor: "eval",
  });
  await applyFixtureInOneTransaction(stack.sql, input.slug, input.scenario.fixture);
  await stack.setMocks(input.scenario.mocks);
}

type Judged = {
  readonly subject: string;
  readonly scenario: Scenario & { readonly name: string };
  readonly slug: string;
  readonly runId: string;
  readonly result: RunResult;
  readonly created: readonly { readonly fingerprint: string; readonly measurement: unknown }[];
  readonly extraProblems: readonly string[];
  readonly tokenBudget: number;
};

async function judge(stack: Stack, input: Judged): Promise<ScenarioOutcome> {
  const { scenario, result } = input;
  const found = input.created.map((row) => row.fingerprint).toSorted((a, b) => a.localeCompare(b));
  const expected = scenario.expected_fingerprints.toSorted((a, b) => a.localeCompare(b));
  const measurement = await Promise.all(
    input.created.map((row) =>
      measurementProblems(stack, { slug: input.slug, asOf: scenario.as_of, measurement: row.measurement }),
    ),
  );
  const problems = [
    ...(result.status === "failed" ? [result.error] : []),
    ...input.extraProblems,
    ...measurement.flat(),
  ];
  const rejections = stack.rejectionsIn(input.runId);
  const missing = expected.filter((fingerprint) => !found.includes(fingerprint));
  const unexpected = found.filter((fingerprint) => !expected.includes(fingerprint));
  return {
    check: input.subject,
    scenario: scenario.name,
    kind: scenario.kind,
    status: result.status,
    expected,
    found,
    missing,
    unexpected,
    rejections,
    problems,
    tokens: result.tokensIn + result.tokensOut,
    tokenBudget: input.tokenBudget,
    costUsdMicros: result.costUsdMicros,
    passed:
      result.status === "ok" &&
      missing.length === 0 &&
      unexpected.length === 0 &&
      rejections === 0 &&
      problems.length === 0,
  };
}

async function runScenario(
  stack: Stack,
  options: EvalOptions,
  job: { readonly check: CheckDefinition; readonly scenario: Scenario; readonly slug: string },
): Promise<ScenarioOutcome> {
  const { check, scenario, slug } = job;
  await prepareClient(stack, { slug, name: `Eval ${check.key} ${scenario.name}`, scenario, checkKey: check.key });
  const [run] = await stack.database.db
    .insert(schema.agentRuns)
    .values({ clientId: slug, checkKey: check.key })
    .returning({ id: schema.agentRuns.id });
  if (run === undefined) throw new Error("agent run insert returned no row");

  const scenarioRuntime = (options.forScenario ?? fakeScenarioRuntime(options.secret))(scenario);
  const result = await runCheckOrFail(scenarioRuntime.runtime, {
    clientId: slug,
    runId: run.id,
    checkKey: check.key,
    instructions: renderInstructions(check.instructions, {
      thresholds: check.defaults.thresholds,
      declineReasons: scenario.decline_reasons,
    }),
    tools: check.tools.servers.map((server) => ({ server, url: stack.urls[server] })),
    tokenBudget: check.defaults.token_budget,
    context: checkContextSchema.parse({
      client_id: slug,
      as_of: scenario.as_of,
      decline_reasons: scenario.decline_reasons,
    }),
  });
  await stack.database.db
    .update(schema.agentRuns)
    .set({
      status: result.status,
      finishedAt: new Date(),
      tokensIn: result.tokensIn,
      tokensOut: result.tokensOut,
      costUsdMicros: result.costUsdMicros,
      transcriptRef: result.transcriptRef,
      error: result.status === "failed" ? result.error : null,
    })
    .where(and(eq(schema.agentRuns.clientId, slug), eq(schema.agentRuns.id, run.id)));

  const created = await stack.database.db
    .select({ fingerprint: schema.actions.fingerprint, measurement: schema.actions.measurement })
    .from(schema.actions)
    .where(and(eq(schema.actions.clientId, slug), eq(schema.actions.runId, run.id)));
  const transcript = scenarioRuntime.transcript(result.transcriptRef);
  return judge(stack, {
    subject: check.key,
    scenario,
    slug,
    runId: run.id,
    result,
    created,
    extraProblems: transcript === undefined ? [] : scriptProblems(scenario, transcript),
    tokenBudget: check.defaults.token_budget,
  });
}

export function fakeSkillRuntime(secret: string) {
  return (skill: SkillDefinition, scenario: SkillScenario): ScenarioRuntime => {
    const runtime = createFakeRuntime({
      secret,
      scripts: () => undefined,
      skillScripts: (input) => skillScript(skill, scenario, input.clientId),
    });
    return { runtime, transcript: runtime.transcript };
  };
}

export function reportProblems(
  finalText: string | null,
  transcript: readonly TranscriptEntry[] | undefined,
): readonly string[] {
  if (finalText === null) return ["the run ended without a report"];
  const parsed = skillReportDraftSchema.safeParse(reportJson(finalText));
  if (!parsed.success) return [`the report does not match the fixed shape: ${z.prettifyError(parsed.error)}`];
  const report = parsed.data;
  const unsourced = reportFigureProblems(report);
  const unsupported =
    transcript === undefined
      ? []
      : report.findings.flatMap((finding, index) =>
          unsupportedEvidence(finding, transcript).map((problem) => `finding ${index}: ${problem}`),
        );
  return [...unsourced, ...unsupported];
}

async function runSkillOrFail(runtime: AgentRuntime, input: RunSkillInput): Promise<SkillRunResult> {
  try {
    return await runtime.runSkill(input);
  } catch (error) {
    return {
      status: "failed",
      error: errorMessage(error),
      tokensIn: 0,
      tokensOut: 0,
      costUsdMicros: 0,
      transcriptRef: `failed:${input.runId}`,
      finalText: null,
    };
  }
}

async function runSkillScenario(
  stack: Stack,
  options: EvalOptions,
  job: { readonly skill: SkillDefinition; readonly scenario: SkillScenario; readonly slug: string },
): Promise<ScenarioOutcome> {
  const { skill, scenario, slug } = job;
  await prepareClient(stack, {
    slug,
    name: `Eval ${skill.key} ${scenario.name}`,
    scenario,
    checkKey: skill.meta.check_key,
  });
  const startedBy = await createUser(stack.database.db, {
    user: { email: `eval-${slug}@example.test`, name: "Eval", role: "marketer" },
    actor: "eval",
  });
  const inputs = skillInputValuesSchema(skill.inputs).parse(scenario.inputs);
  const [run] = await stack.database.db
    .insert(schema.skillRuns)
    .values({ clientId: slug, skillKey: skill.key, inputs, startedBy, status: "running" })
    .returning({ id: schema.skillRuns.id });
  if (run === undefined) throw new Error("skill run insert returned no row");

  const scenarioRuntime = (options.forSkillScenario ?? fakeSkillRuntime(options.secret))(skill, scenario);
  const result = await runSkillOrFail(scenarioRuntime.runtime, {
    clientId: slug,
    runId: run.id,
    skillKey: skill.key,
    instructions: skill.instructions,
    tools: skill.tools.servers.map((server) => ({ server, url: stack.urls[server] })),
    allowedTools: skill.tools.tools,
    tokenBudget: skill.budget.token_budget,
    maxRunSeconds: skill.budget.max_run_seconds,
    context: skillContextSchema.parse({ client_id: slug, as_of: scenario.as_of, inputs }),
  });
  await stack.database.db
    .update(schema.skillRuns)
    .set({
      status: result.status,
      finishedAt: new Date(),
      tokensIn: result.tokensIn,
      tokensOut: result.tokensOut,
      costUsdMicros: result.costUsdMicros,
    })
    .where(and(eq(schema.skillRuns.clientId, slug), eq(schema.skillRuns.id, run.id)));

  const created = await stack.database.db
    .select({ fingerprint: schema.actions.fingerprint, measurement: schema.actions.measurement })
    .from(schema.actions)
    .where(and(eq(schema.actions.clientId, slug), eq(schema.actions.skillRunId, run.id)));
  const transcript = scenarioRuntime.transcript(result.transcriptRef);
  return judge(stack, {
    subject: `skill:${skill.key}`,
    scenario,
    slug,
    runId: run.id,
    result,
    created,
    extraProblems: [
      ...(transcript === undefined ? [] : scriptProblems(scenario, transcript)),
      ...reportProblems(result.finalText, transcript),
    ],
    tokenBudget: skill.budget.token_budget,
  });
}

export async function runEval(options: EvalOptions): Promise<readonly ScenarioOutcome[]> {
  const stack = await startStack(options);
  const skills = options.skills ?? [];
  const jobs = [
    ...options.checks.flatMap((check) =>
      check.scenarios.map((scenario) => (slug: string) => runScenario(stack, options, { check, scenario, slug })),
    ),
    ...skills.flatMap((skill) =>
      skill.scenarios.map((scenario) => (slug: string) => runSkillScenario(stack, options, { skill, scenario, slug })),
    ),
    ...(options.writers ?? []).map(
      (scenario) => (slug: string) =>
        runWriterScenario((options.forWriterScenario ?? fakeWriterRuntime(options.secret))(scenario), {
          scenario,
          clientId: slug,
        }),
    ),
  ];
  try {
    await syncSkills(stack.database.db, skillRows(new Map(skills.map((skill) => [skill.key, skill]))));
    return await jobs.reduce<Promise<readonly ScenarioOutcome[]>>(
      async (previous, job, index) => [...(await previous), await job(`${stack.database.prefix}_e${index}`)],
      Promise.resolve([]),
    );
  } finally {
    await stack.stop();
  }
}

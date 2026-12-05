import { bindTools, errorMessage, type SkillRunResult } from "@citeladder/agent-runtime";
import { reportFigureProblems, skillContextSchema, type SkillDefinition } from "@citeladder/agents";
import {
  capReached,
  capReason,
  LIMITS,
  OPEN_SKILL_RUN_STATUSES,
  reportJson,
  reportMarkdown,
  skillReportDraftSchema,
  tidyPercents,
  type SkillReport,
  type SkillRunPayload,
} from "@citeladder/core";
import { schema, skillCap, type Database } from "@citeladder/db";
import { and, eq, inArray } from "drizzle-orm";
import type { AgentRunScope } from "../agents/run.ts";
import { dataAsOf } from "../agents/as-of.ts";
import { clientTimeZone } from "../clients.ts";

type RunCounts = Readonly<Record<string, number | string>>;
type RunKey = { readonly clientId: string; readonly runId: string };

function ofRun(run: RunKey) {
  return and(eq(schema.skillRuns.clientId, run.clientId), eq(schema.skillRuns.id, run.runId));
}

async function closeRun(db: Database, run: RunKey & { readonly error: string; readonly now: Date }) {
  await db
    .update(schema.skillRuns)
    .set({ status: "failed", finishedAt: run.now, error: run.error.slice(0, LIMITS.externalTextBytes) })
    .where(and(ofRun(run), inArray(schema.skillRuns.status, OPEN_SKILL_RUN_STATUSES)));
}

function ofOpenRun(run: RunKey) {
  return and(ofRun(run), eq(schema.skillRuns.status, "running"));
}

async function startQueued(db: Database, run: RunKey & { readonly now: Date }): Promise<boolean> {
  const started = await db
    .update(schema.skillRuns)
    .set({ status: "running", startedAt: run.now })
    .where(and(ofRun(run), eq(schema.skillRuns.status, "queued")))
    .returning({ id: schema.skillRuns.id });
  return started.length > 0;
}

function parseReport(text: string | null) {
  if (text === null) return { kind: "missing" as const };
  const parsed = skillReportDraftSchema.safeParse(reportJson(tidyPercents(text)));
  return parsed.success ? { kind: "parsed" as const, draft: parsed.data } : { kind: "invalid" as const };
}

async function raisedActions(db: Database, run: RunKey) {
  const rows = await db
    .select({ id: schema.actions.id, fingerprint: schema.actions.fingerprint, title: schema.actions.title })
    .from(schema.actions)
    .where(and(eq(schema.actions.clientId, run.clientId), eq(schema.actions.skillRunId, run.runId)))
    .orderBy(schema.actions.createdAt)
    .limit(LIMITS.actionsPerRun);
  return rows.map((row) => ({ action_id: row.id, fingerprint: row.fingerprint, title: row.title }));
}

export function settle(result: SkillRunResult, raised: SkillReport["actions_raised"]) {
  const report = parseReport(result.finalText);
  const stored = (partial: boolean) =>
    report.kind === "parsed" ? { ...report.draft, actions_raised: raised, partial } : null;
  switch (result.status) {
    case "ok": {
      if (report.kind !== "parsed") {
        return {
          status: "failed" as const,
          report: null,
          error: `the report is ${report.kind}; it must be the fixed JSON shape`,
        };
      }
      const problems = reportFigureProblems(report.draft);
      return problems.length === 0
        ? { status: "ok" as const, report: stored(false), error: null }
        : { status: "failed" as const, report: stored(true), error: `the report ${problems.join("; ")}` };
    }
    case "budget_stopped":
      return { status: "budget_stopped" as const, report: stored(true), error: "the run reached its token budget" };
    case "failed":
      return { status: "failed" as const, report: stored(true), error: result.error };
    default: {
      const unreachable: never = result;
      return unreachable;
    }
  }
}

async function runSkillOrFail(
  scope: AgentRunScope,
  input: Parameters<AgentRunScope["agents"]["runtime"]["runSkill"]>[0],
) {
  try {
    return await scope.agents.runtime.runSkill(input);
  } catch (error) {
    const failed: SkillRunResult = {
      status: "failed",
      error: errorMessage(error),
      tokensIn: 0,
      tokensOut: 0,
      costUsdMicros: 0,
      transcriptRef: `failed:${input.runId}`,
      finalText: null,
    };
    return failed;
  }
}

export async function runSkillJob(scope: AgentRunScope, job: SkillRunPayload): Promise<RunCounts> {
  const run = { clientId: job.clientId, runId: job.skillRunId };
  const [row] = await scope.db
    .select({
      status: schema.skillRuns.status,
      skillKey: schema.skillRuns.skillKey,
      inputs: schema.skillRuns.inputs,
      queuedAt: schema.skillRuns.startedAt,
    })
    .from(schema.skillRuns)
    .where(ofRun(run));
  if (row?.status !== "queued") return { skipped: "skill run is not queued" };
  if (scope.now().getTime() - row.queuedAt.getTime() > LIMITS.skillStaleMinutes * 60_000) {
    await closeRun(scope.db, { ...run, error: "abandoned: the run waited too long in the queue", now: scope.now() });
    return { runId: run.runId, status: "failed", refused: "stale" };
  }
  const skill = scope.agents.skills.get(row.skillKey);
  if (skill === undefined) {
    await closeRun(scope.db, { ...run, error: "this skill is not installed in the worker", now: scope.now() });
    return { runId: run.runId, status: "failed" };
  }
  const timeZone = await clientTimeZone(scope.db, run.clientId);
  const now = scope.now();
  const cap = await skillCap(scope.db, {
    clientId: run.clientId,
    timeZone,
    now,
    inrPerUsd: scope.agents.inrPerUsd,
    exceptRunId: run.runId,
  });
  if (capReached(cap)) {
    await closeRun(scope.db, { ...run, error: capReason(cap), now });
    return { runId: run.runId, status: "failed", refused: "daily_cap" };
  }
  if (!(await startQueued(scope.db, { ...run, now }))) return { skipped: "skill run is not queued" };
  try {
    return await runStarted(scope, { ...run, skill, timeZone, inputs: row.inputs });
  } catch (error) {
    await closeRun(scope.db, { ...run, error: errorMessage(error), now: scope.now() });
    throw error;
  }
}

async function runStarted(
  scope: AgentRunScope,
  run: RunKey & { readonly skill: SkillDefinition; readonly timeZone: string; readonly inputs: unknown },
): Promise<RunCounts> {
  const { skill, timeZone } = run;
  const asOf = await dataAsOf(scope.db, { clientId: run.clientId, timeZone, now: scope.now() });
  const result = await runSkillOrFail(scope, {
    clientId: run.clientId,
    runId: run.runId,
    skillKey: skill.key,
    instructions: skill.instructions,
    tools: bindTools(skill.tools.servers, scope.agents.toolUrls),
    allowedTools: skill.tools.tools,
    tokenBudget: skill.budget.token_budget,
    maxRunSeconds: skill.budget.max_run_seconds,
    context: skillContextSchema.parse({ client_id: run.clientId, as_of: asOf, timezone: timeZone, inputs: run.inputs }),
  });
  const raised = await raisedActions(scope.db, run);
  const settled = settle(result, raised);
  await scope.db
    .update(schema.skillRuns)
    .set({
      status: settled.status,
      finishedAt: scope.now(),
      tokensIn: result.tokensIn,
      tokensOut: result.tokensOut,
      costUsdMicros: result.costUsdMicros,
      report: settled.report,
      reportMd: settled.report === null ? null : reportMarkdown(skill.meta.title, settled.report),
      error: settled.error === null ? null : settled.error.slice(0, LIMITS.externalTextBytes),
    })
    .where(ofOpenRun(run));
  if (settled.status !== "ok") {
    scope.logger.warn("skill run did not finish ok", {
      clientId: run.clientId,
      skill: skill.key,
      error: settled.error,
    });
  }
  return { runId: run.runId, status: settled.status, asOf, actionsRaised: raised.length };
}

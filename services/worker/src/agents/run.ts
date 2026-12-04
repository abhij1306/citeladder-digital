import {
  bindTools,
  errorMessage,
  type AgentRuntime,
  type McpServerName,
  type RunCheckInput,
  type RunResult,
} from "@citeladder/agent-runtime";
import { checkContextSchema, DECLINE_REASONS_SHOWN, renderInstructions, type Catalog } from "@citeladder/agents";
import {
  CHECK_KEYS,
  clientSlugSchema,
  LIMITS,
  PRIORITIES,
  thresholdsFor,
  type CheckKey,
  type Logger,
} from "@citeladder/core";
import { schema, type Database } from "@citeladder/db";
import { and, count, desc, eq, lt, sql } from "drizzle-orm";
import { z } from "zod";
import { clientTimeZone } from "../clients.ts";
import { dataAsOf } from "./as-of.ts";

export type AgentDeps = {
  readonly runtime: AgentRuntime;
  readonly catalog: Catalog;
  readonly toolUrls: Readonly<Record<McpServerName, string>>;
  readonly staleAfterMs: number;
};

export type AgentRunScope = {
  readonly db: Database;
  readonly agents: AgentDeps;
  readonly logger: Logger;
  readonly now: () => Date;
};

export const agentRunPayloadSchema = z.object({ clientId: clientSlugSchema, checkKey: z.enum(CHECK_KEYS) });
export type AgentRunPayload = z.infer<typeof agentRunPayloadSchema>;

type RunCounts = Readonly<Record<string, number | string>>;
type CheckOf = { readonly clientId: string; readonly checkKey: CheckKey };

const declinePayloadSchema = z.object({ reason: z.string().trim().min(1), note: z.string().trim().optional() });

function clip(text: string, chars: number): string {
  const flat = text.replaceAll(/\s+/g, " ").trim();
  return flat.length <= chars ? flat : `${flat.slice(0, chars - 1).trimEnd()}…`;
}

export async function declineReasons(db: Database, check: CheckOf): Promise<string[]> {
  const rows = await db
    .select({ title: schema.actions.title, payload: schema.actionEvents.payload })
    .from(schema.actionEvents)
    .innerJoin(
      schema.actions,
      and(
        eq(schema.actions.clientId, schema.actionEvents.clientId),
        eq(schema.actions.id, schema.actionEvents.actionId),
      ),
    )
    .where(
      and(
        eq(schema.actionEvents.clientId, check.clientId),
        eq(schema.actions.checkKey, check.checkKey),
        eq(schema.actionEvents.type, "declined"),
      ),
    )
    .orderBy(desc(schema.actionEvents.at))
    .limit(DECLINE_REASONS_SHOWN);
  return rows.flatMap((row) => {
    const parsed = declinePayloadSchema.safeParse(row.payload);
    if (!parsed.success) return [];
    const note = parsed.data.note === undefined || parsed.data.note === "" ? "" : ` (${parsed.data.note})`;
    return [clip(`${row.title}: ${parsed.data.reason}${note}`, LIMITS.declineReasonChars)];
  });
}

const priorityRank = sql`array_position(array[${sql.join(
  PRIORITIES.map((priority) => sql`${priority}`),
  sql`, `,
)}]::text[], ${schema.actions.priority})`;

export async function runSummary(db: Database, run: { readonly clientId: string; readonly runId: string }) {
  const ofRun = and(eq(schema.actions.clientId, run.clientId), eq(schema.actions.runId, run.runId));
  const [[counted], [top]] = await Promise.all([
    db.select({ raised: count() }).from(schema.actions).where(ofRun),
    db
      .select({ finding: schema.actions.finding })
      .from(schema.actions)
      .where(ofRun)
      .orderBy(priorityRank, sql`${schema.actions.estImpactPaiseMonth} desc nulls last`)
      .limit(1),
  ]);
  return {
    raised: counted?.raised ?? 0,
    summary: top === undefined ? null : clip(top.finding, LIMITS.runSummaryChars),
  };
}

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

async function closeAbandonedRuns(tx: Tx, check: CheckOf & { readonly before: Date; readonly now: Date }) {
  await tx
    .update(schema.agentRuns)
    .set({ status: "failed", finishedAt: check.now, error: "abandoned: the worker stopped before the run finished" })
    .where(
      and(
        eq(schema.agentRuns.clientId, check.clientId),
        eq(schema.agentRuns.checkKey, check.checkKey),
        eq(schema.agentRuns.status, "running"),
        lt(schema.agentRuns.startedAt, check.before),
      ),
    );
}

async function hasRunningRun(tx: Tx, check: CheckOf): Promise<boolean> {
  const [row] = await tx
    .select({ id: schema.agentRuns.id })
    .from(schema.agentRuns)
    .where(
      and(
        eq(schema.agentRuns.clientId, check.clientId),
        eq(schema.agentRuns.checkKey, check.checkKey),
        eq(schema.agentRuns.status, "running"),
      ),
    )
    .limit(1);
  return row !== undefined;
}

function startRunOnce(scope: AgentRunScope, check: CheckOf): Promise<string | null> {
  const lockKey = ["agent_run", check.clientId, check.checkKey].join(":");
  return scope.db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${lockKey}))`);
    const now = scope.now();
    const before = new Date(now.getTime() - scope.agents.staleAfterMs);
    await closeAbandonedRuns(tx, { ...check, before, now });
    if (await hasRunningRun(tx, check)) return null;
    const [created] = await tx
      .insert(schema.agentRuns)
      .values({ clientId: check.clientId, checkKey: check.checkKey, startedAt: now })
      .returning({ id: schema.agentRuns.id });
    if (created === undefined) throw new Error("agent run insert returned no row");
    return created.id;
  });
}

async function checkSettings(db: Database, check: CheckOf) {
  const [row] = await db
    .select({
      enabled: schema.checks.enabled,
      thresholds: schema.checks.thresholds,
      tokenBudget: schema.checks.tokenBudget,
    })
    .from(schema.checks)
    .where(and(eq(schema.checks.clientId, check.clientId), eq(schema.checks.checkKey, check.checkKey)));
  return row;
}

async function runOrFail(runtime: AgentRuntime, input: RunCheckInput): Promise<RunResult> {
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

export async function runAgentCheck(scope: AgentRunScope, job: AgentRunPayload): Promise<RunCounts> {
  const check = scope.agents.catalog.get(job.checkKey);
  if (check === undefined) return { skipped: "check not installed" };
  const settings = await checkSettings(scope.db, job);
  if (settings?.enabled !== true) return { skipped: "check disabled" };
  const now = scope.now();
  const timeZone = await clientTimeZone(scope.db, job.clientId);
  const [asOf, reasons] = await Promise.all([
    dataAsOf(scope.db, { clientId: job.clientId, timeZone, now }),
    declineReasons(scope.db, job),
  ]);
  const request = {
    clientId: job.clientId,
    checkKey: job.checkKey,
    instructions: renderInstructions(check.instructions, {
      thresholds: thresholdsFor(job.checkKey, settings.thresholds),
      declineReasons: reasons,
    }),
    tools: bindTools(check.tools.servers, scope.agents.toolUrls),
    tokenBudget: settings.tokenBudget,
    context: checkContextSchema.parse({
      client_id: job.clientId,
      as_of: asOf,
      timezone: timeZone,
      decline_reasons: reasons,
    }),
  };
  const runId = await startRunOnce(scope, job);
  if (runId === null) return { skipped: "a run of this check is in progress" };

  const result = await runOrFail(scope.agents.runtime, { ...request, runId });
  const { raised, summary } = await runSummary(scope.db, { clientId: job.clientId, runId });
  await scope.db
    .update(schema.agentRuns)
    .set({
      status: result.status,
      finishedAt: scope.now(),
      tokensIn: result.tokensIn,
      tokensOut: result.tokensOut,
      costUsdMicros: result.costUsdMicros,
      actionsRaised: raised,
      transcriptRef: result.transcriptRef,
      error: result.status === "failed" ? clip(result.error, LIMITS.externalTextBytes) : null,
      summary,
    })
    .where(and(eq(schema.agentRuns.clientId, job.clientId), eq(schema.agentRuns.id, runId)));
  if (result.status === "failed") {
    scope.logger.warn("agent run failed", { clientId: job.clientId, check: job.checkKey, error: result.error });
  }
  return { runId, status: result.status, asOf, actionsRaised: raised, tokens: result.tokensIn + result.tokensOut };
}

export async function checksNeverRun(db: Database, input: { readonly clientId: string; readonly catalog: Catalog }) {
  const rows = await db
    .select({ checkKey: schema.checks.checkKey })
    .from(schema.checks)
    .where(
      and(
        eq(schema.checks.clientId, input.clientId),
        eq(schema.checks.enabled, true),
        sql`not exists (select 1 from ${schema.agentRuns} where ${schema.agentRuns.clientId} = ${schema.checks.clientId} and ${schema.agentRuns.checkKey} = ${schema.checks.checkKey})`,
      ),
    );
  return rows.map((row) => row.checkKey).filter((key) => input.catalog.has(key));
}

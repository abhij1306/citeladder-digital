import {
  createLogger,
  ENGINE_WRITE_QUEUE,
  engineWriteAudit,
  engineWriteJobId,
  engineWriteOutcomeSchema,
  parseEngineWrite,
  type EngineAnswer,
  type EngineWriteRequest,
} from "@citeladder/core";
import { schema, type Database } from "@citeladder/db";
import { runWaitedJob, type WaitedAnswer, type WaitedJob } from "./agent-queue";

export const ENGINE_WRITE_WAIT_MS = 15_000;

export type RunJob = (job: WaitedJob) => Promise<WaitedAnswer>;
export type EngineWriteDeps = { readonly db: Database; readonly run: RunJob };

const logger = createLogger("console:engine-writes");

function safeEngineWrite(input: EngineWriteRequest): EngineWriteRequest | undefined {
  try {
    return parseEngineWrite({ name: input.job, data: input.payload });
  } catch (error) {
    logger.error("engine write not queued", {
      job: input.job,
      error: error instanceof Error ? error.message : String(error),
    });
    return undefined;
  }
}

async function auditAnswer(db: Database, input: { request: EngineWriteRequest; outcome: string }) {
  const audit = engineWriteAudit(input.request);
  await db.insert(schema.auditLog).values({
    actor: input.request.payload.actor,
    verb: audit.verb,
    target: audit.target,
    payload: { outcome: input.outcome, ...audit.detail },
  });
}

export function queuedRunner(env: NodeJS.ProcessEnv): RunJob {
  return (job) => runWaitedJob(env, job, ENGINE_WRITE_WAIT_MS);
}

export async function requestEngineWrite(deps: EngineWriteDeps, input: EngineWriteRequest): Promise<EngineAnswer> {
  const request = safeEngineWrite(input);
  if (request === undefined) return { kind: "unavailable" };
  const answer = await deps.run({
    queue: ENGINE_WRITE_QUEUE,
    name: request.job,
    data: request.payload,
    jobId: engineWriteJobId(request),
  });
  switch (answer.kind) {
    case "finished": {
      const outcome = engineWriteOutcomeSchema.safeParse(answer.value);
      return outcome.success ? outcome.data : { kind: "failed" };
    }
    case "pending":
      return { kind: "queued" };
    case "job_failed":
      await auditAnswer(deps.db, { request, outcome: "failed" });
      return { kind: "failed" };
    case "unavailable":
      await auditAnswer(deps.db, { request, outcome: "unavailable" });
      return { kind: "unavailable" };
    default: {
      const unreachable: never = answer;
      return unreachable;
    }
  }
}

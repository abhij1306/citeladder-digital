import {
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

function safeEngineWrite(input: EngineWriteRequest): EngineWriteRequest | undefined {
  try {
    return parseEngineWrite({ name: input.job, data: input.payload });
  } catch {
    return undefined;
  }
}

export function queuedRunner(env: NodeJS.ProcessEnv): RunJob {
  return (job) => runWaitedJob(env, job, ENGINE_WRITE_WAIT_MS);
}

export async function requestEngineWrite(deps: EngineWriteDeps, input: EngineWriteRequest): Promise<EngineAnswer> {
  const request = safeEngineWrite(input);
  if (request === undefined) return { kind: "failed" };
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
      return { kind: "failed" };
    case "unavailable": {
      const audit = engineWriteAudit(request);
      await deps.db.insert(schema.auditLog).values({
        actor: request.payload.actor,
        verb: audit.verb,
        target: audit.target,
        payload: { outcome: "unavailable", ...audit.detail },
      });
      return { kind: "unavailable" };
    }
    default: {
      const unreachable: never = answer;
      return unreachable;
    }
  }
}

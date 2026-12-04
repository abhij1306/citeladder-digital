import { AGENT_QUEUE, AGENT_RUN_JOB, manualRunJobId, QUEUE_PREFIX, type CheckKey } from "@citeladder/core";
import { Queue } from "bullmq";
import { z } from "zod";

const envSchema = z.object({ REDIS_URL: z.url({ protocol: /^rediss?$/ }) });
const QUEUE_ANSWER_MS = 5_000;
const KEEP_DONE_SECONDS = 7 * 86_400;
const KEEP_FAILED_SECONDS = 30 * 86_400;

export type RunQueue = Pick<Queue, "add">;
export type RunRequest = { readonly clientId: string; readonly checks: readonly CheckKey[]; readonly at: Date };

const holder = globalThis as typeof globalThis & { citeladderAgentQueue?: Queue };

export function agentQueue(env: NodeJS.ProcessEnv): RunQueue | undefined {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) return undefined;
  holder.citeladderAgentQueue ??= new Queue(AGENT_QUEUE, {
    connection: { url: parsed.data.REDIS_URL, maxRetriesPerRequest: 1, connectTimeout: QUEUE_ANSWER_MS },
    prefix: QUEUE_PREFIX,
  });
  return holder.citeladderAgentQueue;
}

function within<T>(work: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("queue did not answer")), ms);
    work.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

export async function queueRuns(queue: RunQueue, request: RunRequest): Promise<"queued" | "unavailable"> {
  const adds = Promise.all(
    request.checks.map((checkKey) =>
      queue.add(
        AGENT_RUN_JOB,
        { clientId: request.clientId, checkKey },
        {
          jobId: manualRunJobId({ clientId: request.clientId, checkKey, at: request.at }),
          attempts: 1,
          removeOnComplete: { age: KEEP_DONE_SECONDS },
          removeOnFail: { age: KEEP_FAILED_SECONDS },
        },
      ),
    ),
  );
  try {
    await within(adds, QUEUE_ANSWER_MS);
    return "queued";
  } catch {
    return "unavailable";
  }
}

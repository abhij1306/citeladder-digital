import {
  AGENT_RUN_JOB,
  AGENTS_QUEUE,
  agentRunPayloadSchema,
  QUEUE_PREFIX,
  type AgentRunPayload,
} from "@citeladder/core";
import { Queue } from "bullmq";
import { z } from "zod";

const CONNECT_TIMEOUT_MS = 3_000;
const RUN_ATTEMPTS = 3;
const RUN_BACKOFF_MS = 30_000;
const redisUrlSchema = z.url({ protocol: /^rediss?$/ });

export type Enqueued = { readonly kind: "queued"; readonly jobId: string } | { readonly kind: "unavailable" };

export async function enqueueAgentRun(env: NodeJS.ProcessEnv, payload: AgentRunPayload): Promise<Enqueued> {
  const url = redisUrlSchema.safeParse(env["REDIS_URL"]);
  if (!url.success) return { kind: "unavailable" };
  const queue = new Queue(AGENTS_QUEUE, {
    prefix: QUEUE_PREFIX,
    connection: {
      url: url.data,
      connectTimeout: CONNECT_TIMEOUT_MS,
      maxRetriesPerRequest: 1,
      retryStrategy: () => null,
    },
  });
  queue.on("error", () => undefined);
  try {
    const run = agentRunPayloadSchema.parse(payload);
    const job = await queue.add(AGENT_RUN_JOB, run, {
      jobId: `agent_run--${run.clientId}--${run.checkKey}--${run.request ?? "scheduled"}`,
      attempts: RUN_ATTEMPTS,
      backoff: { type: "exponential", delay: RUN_BACKOFF_MS },
      removeOnComplete: true,
      removeOnFail: true,
    });
    return job.id === undefined ? { kind: "unavailable" } : { kind: "queued", jobId: job.id };
  } catch {
    return { kind: "unavailable" };
  } finally {
    await queue.close().catch(() => undefined);
  }
}

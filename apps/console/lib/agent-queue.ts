import {
  AGENT_QUEUE,
  AGENT_RUN_JOB,
  createLogger,
  manualRunJobId,
  QUEUE_PREFIX,
  SKILL_RUN_JOB,
  agentRunPayloadSchema,
  skillRunJobId,
  skillRunPayloadSchema,
  TAG_COMPETITOR_AD_JOB,
  tagCompetitorAdPayloadSchema,
  type CheckKey,
} from "@citeladder/core";
import { Queue } from "bullmq";
import { z } from "zod";

const envSchema = z.object({ REDIS_URL: z.url({ protocol: /^rediss?$/ }) });
const QUEUE_ANSWER_MS = 5_000;
const KEEP_DONE_SECONDS = 7 * 86_400;
const KEEP_FAILED_SECONDS = 30 * 86_400;
const logger = createLogger("console:agent-queue");

export type RunQueue = Pick<Queue, "addBulk">;
export type RunRequest = { readonly clientId: string; readonly checks: readonly CheckKey[]; readonly at: Date };
export type QueueOutcome = "queued" | "unavailable" | "unconfirmed";

const holder = globalThis as typeof globalThis & { citeladderAgentQueue?: Queue };

function createQueue(url: string): Queue {
  const queue = new Queue(AGENT_QUEUE, {
    connection: { url, maxRetriesPerRequest: 1, connectTimeout: QUEUE_ANSWER_MS },
    prefix: QUEUE_PREFIX,
  });
  queue.on("error", (error: Error) => logger.error("agent queue error", { error: error.message }));
  return queue;
}

export function agentQueue(env: NodeJS.ProcessEnv): RunQueue | undefined {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) return undefined;
  holder.citeladderAgentQueue ??= createQueue(parsed.data.REDIS_URL);
  return holder.citeladderAgentQueue;
}

const TIMED_OUT = Symbol("timed out");

function within<T>(work: Promise<T>, ms: number): Promise<T | typeof TIMED_OUT> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve(TIMED_OUT), ms);
    work.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

type RunJob = Parameters<RunQueue["addBulk"]>[0][number];

async function addJobs(queue: RunQueue, jobs: RunJob[]): Promise<QueueOutcome> {
  try {
    return (await within(queue.addBulk(jobs), QUEUE_ANSWER_MS)) === TIMED_OUT ? "unconfirmed" : "queued";
  } catch (error) {
    logger.warn("agent runs not confirmed", { error: error instanceof Error ? error.message : String(error) });
    return "unconfirmed";
  }
}

export function queueRuns(queue: RunQueue, request: RunRequest): Promise<QueueOutcome> {
  return addJobs(
    queue,
    request.checks.map((checkKey) => ({
      name: AGENT_RUN_JOB,
      data: { clientId: request.clientId, checkKey },
      opts: {
        jobId: manualRunJobId({ clientId: request.clientId, checkKey, at: request.at }),
        attempts: 1,
        removeOnComplete: { age: KEEP_DONE_SECONDS },
        removeOnFail: { age: KEEP_FAILED_SECONDS },
      },
    })),
  );
}

export function queueCreativeBrief(queue: RunQueue, clientId: string): Promise<QueueOutcome> {
  const data = agentRunPayloadSchema.parse({ clientId, checkKey: "creative_fatigue", request: "creative_brief" });
  return addJobs(queue, [
    {
      name: AGENT_RUN_JOB,
      data,
      opts: {
        jobId: `${AGENT_RUN_JOB}--${clientId}--${data.checkKey}--${data.request}`,
        attempts: 1,
        removeOnComplete: true,
        removeOnFail: true,
      },
    },
  ]);
}

export function queueSkillRun(queue: RunQueue, run: { readonly clientId: string; readonly runId: string }) {
  const data = skillRunPayloadSchema.parse({ clientId: run.clientId, skillRunId: run.runId });
  return addJobs(queue, [
    {
      name: SKILL_RUN_JOB,
      data,
      opts: {
        jobId: skillRunJobId(run.runId),
        attempts: 1,
        removeOnComplete: { age: KEEP_DONE_SECONDS },
        removeOnFail: { age: KEEP_FAILED_SECONDS },
      },
    },
  ]);
}

export function queueAdTagging(queue: RunQueue, ad: { readonly clientId: string; readonly adId: string }) {
  return addJobs(queue, [
    {
      name: TAG_COMPETITOR_AD_JOB,
      data: tagCompetitorAdPayloadSchema.parse(ad),
      opts: {
        jobId: `${TAG_COMPETITOR_AD_JOB}--${ad.clientId}--${ad.adId}`,
        attempts: 3,
        backoff: { type: "exponential", delay: 30_000 },
        removeOnComplete: { age: KEEP_DONE_SECONDS },
        removeOnFail: { age: KEEP_FAILED_SECONDS },
      },
    },
  ]);
}

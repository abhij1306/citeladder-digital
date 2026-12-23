import {
  type AD_QUEUE,
  type AD_VISUAL_QUEUE,
  AGENT_QUEUE,
  AGENT_RUN_JOB,
  CHECK_CONNECTIONS_JOB,
  CONNECTION_QUEUE,
  connectionCheckJobId,
  createLogger,
  type ENGINE_WRITE_QUEUE,
  manualRunJobId,
  type PAGE_AUDIT_QUEUE,
  QUEUE_PREFIX,
  SEND_TEAM_MESSAGES_JOB,
  SKILL_RUN_JOB,
  agentRunPayloadSchema,
  skillRunJobId,
  skillRunPayloadSchema,
  TAG_COMPETITOR_AD_JOB,
  tagCompetitorAdPayloadSchema,
  type CheckKey,
} from "@citeladder/core";
import { Queue, QueueEvents, type Job } from "bullmq";
import { z } from "zod";

const envSchema = z.object({ REDIS_URL: z.url({ protocol: /^rediss?$/ }) });
const QUEUE_ANSWER_MS = 5_000;
const KEEP_DONE_SECONDS = 7 * 86_400;
const KEEP_FAILED_SECONDS = 30 * 86_400;
const logger = createLogger("console:agent-queue");

export type RunQueue = Pick<Queue, "addBulk">;
export type RunRequest = { readonly clientId: string; readonly checks: readonly CheckKey[]; readonly at: Date };
export type QueueOutcome = "queued" | "unavailable" | "unconfirmed";

const holder = globalThis as typeof globalThis & {
  citeladderAgentQueue?: Queue;
  citeladderConnectionQueue?: Queue;
  citeladderWaitedQueues?: Map<string, { readonly queue: Queue; readonly events: QueueEvents }>;
};

function createQueue(url: string, name = AGENT_QUEUE): Queue {
  const queue = new Queue(name, {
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

export type WaitedJob = {
  readonly queue:
    | typeof AD_QUEUE
    | typeof AD_VISUAL_QUEUE
    | typeof ENGINE_WRITE_QUEUE
    | typeof CONNECTION_QUEUE
    | typeof PAGE_AUDIT_QUEUE;
  readonly name: string;
  readonly data: unknown;
  readonly jobId: string;
};
export type WaitedAnswer =
  | { readonly kind: "finished"; readonly value: unknown }
  | { readonly kind: "pending" }
  | { readonly kind: "job_failed" }
  | { readonly kind: "unavailable"; readonly mayBeQueued?: true };

type Waited = { readonly queue: Queue; readonly events: QueueEvents };

function waitedQueue(env: NodeJS.ProcessEnv, name: WaitedJob["queue"]): Waited | undefined {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) return undefined;
  holder.citeladderWaitedQueues ??= new Map();
  const known = holder.citeladderWaitedQueues.get(name);
  if (known !== undefined) return known;
  const events = new QueueEvents(name, {
    connection: { url: parsed.data.REDIS_URL, maxRetriesPerRequest: 1, connectTimeout: QUEUE_ANSWER_MS },
    prefix: QUEUE_PREFIX,
  });
  events.on("error", (error: Error) => logger.error("queue events error", { queue: name, error: error.message }));
  const waited = { queue: createQueue(parsed.data.REDIS_URL, name), events };
  holder.citeladderWaitedQueues.set(name, waited);
  return waited;
}

async function afterFailedAdd(queue: Queue, jobId: string): Promise<WaitedAnswer> {
  const found = await within(queue.getJob(jobId), QUEUE_ANSWER_MS).catch(() => TIMED_OUT);
  if (found === TIMED_OUT) return { kind: "unavailable", mayBeQueued: true };
  return found === undefined ? { kind: "unavailable" } : { kind: "pending" };
}

export async function runWaitedJob(env: NodeJS.ProcessEnv, job: WaitedJob, waitMs: number): Promise<WaitedAnswer> {
  const waited = waitedQueue(env, job.queue);
  if (waited === undefined) return { kind: "unavailable" };
  let added: Job | undefined;
  try {
    if ((await within(waited.events.waitUntilReady(), QUEUE_ANSWER_MS)) === TIMED_OUT) return { kind: "unavailable" };
    added = await waited.queue.add(job.name, job.data, {
      jobId: job.jobId,
      attempts: 1,
      removeOnComplete: { age: KEEP_DONE_SECONDS },
      removeOnFail: { age: KEEP_FAILED_SECONDS },
    });
    const value: unknown = await added.waitUntilFinished(waited.events, waitMs);
    return { kind: "finished", value };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.warn("queued job not finished", { job: job.name, error: message });
    if (added === undefined) return afterFailedAdd(waited.queue, job.jobId);
    return (await added.isFailed().catch(() => false)) ? { kind: "job_failed" } : { kind: "pending" };
  }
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

export function connectionQueue(env: NodeJS.ProcessEnv): RunQueue | undefined {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) return undefined;
  holder.citeladderConnectionQueue ??= createQueue(parsed.data.REDIS_URL, CONNECTION_QUEUE);
  return holder.citeladderConnectionQueue;
}

export function queueConnectionCheck(queue: RunQueue, check: { readonly clientId: string; readonly at: Date }) {
  return addJobs(queue, [
    {
      name: CHECK_CONNECTIONS_JOB,
      data: { clientId: check.clientId },
      opts: {
        jobId: connectionCheckJobId(check),
        attempts: 1,
        removeOnComplete: { age: KEEP_DONE_SECONDS },
        removeOnFail: { age: KEEP_FAILED_SECONDS },
      },
    },
  ]);
}

export function queueTeamMessages(queue: RunQueue, send: { readonly clientId: string; readonly at: Date }) {
  return addJobs(queue, [
    {
      name: SEND_TEAM_MESSAGES_JOB,
      data: { clientId: send.clientId },
      opts: {
        jobId: `${SEND_TEAM_MESSAGES_JOB}--${send.clientId}--test-${send.at.getTime()}`,
        attempts: 1,
        removeOnComplete: { age: KEEP_DONE_SECONDS },
        removeOnFail: { age: KEEP_FAILED_SECONDS },
      },
    },
  ]);
}

import { Queue, Worker, type ConnectionOptions, type JobsOptions } from "bullmq";
import { JOB_NAMES, runJob, type ChainInput, type Enqueue, type JobDeps, type JobName } from "./jobs.ts";

export const QUEUE_NAMES = ["ingest", "pipeline"] as const;
export type QueueName = (typeof QUEUE_NAMES)[number];

const QUEUE_OF: Readonly<Record<JobName, QueueName>> = {
  ingest_shopify: "ingest",
  ingest_ads: "ingest",
  pull_engines: "ingest",
  refresh: "pipeline",
  match_orders: "pipeline",
};

export type QueueSettings = {
  readonly connection: ConnectionOptions;
  readonly prefix: string;
  readonly attempts: number;
  readonly backoffMs: number;
};

export type Queues = Readonly<Record<QueueName, Queue>>;

export function queueFor(queues: Queues, name: JobName): Queue {
  return queues[QUEUE_OF[name]];
}

export function jobOptions(settings: QueueSettings): JobsOptions {
  return {
    attempts: settings.attempts,
    backoff: { type: "exponential", delay: settings.backoffMs },
    removeOnComplete: { age: 7 * 86_400, count: 1_000 },
    removeOnFail: { age: 30 * 86_400 },
  };
}

export function createQueues(settings: QueueSettings): Queues {
  const make = (name: QueueName) =>
    new Queue(name, {
      connection: settings.connection,
      prefix: settings.prefix,
      defaultJobOptions: jobOptions(settings),
    });
  return { ingest: make("ingest"), pipeline: make("pipeline") };
}

export function chainedJobId(name: JobName, input: ChainInput): string {
  return `${name}--${input.clientId}--${input.after.replaceAll(":", "-")}`;
}

export function queueEnqueue(queues: Queues): Enqueue {
  return async (name, input) => {
    await queueFor(queues, name).add(
      name,
      { clientId: input.clientId, rematchAll: input.rematchAll },
      { jobId: chainedJobId(name, input) },
    );
  };
}

const jobNames = new Set<string>(JOB_NAMES);

function isJobName(name: string): name is JobName {
  return jobNames.has(name);
}

export function createWorkers(
  settings: QueueSettings,
  deps: Omit<JobDeps, "enqueue">,
  queues: Queues,
): readonly Worker[] {
  const full: JobDeps = { ...deps, enqueue: queueEnqueue(queues) };
  return QUEUE_NAMES.map(
    (queue) =>
      new Worker(
        queue,
        async (job) => {
          if (!isJobName(job.name)) throw new Error(`unknown job ${job.name}`);
          return runJob(full, {
            name: job.name,
            id: job.id ?? job.name,
            payload: job.data,
            retried: job.attemptsMade > 0,
          });
        },
        { connection: settings.connection, prefix: settings.prefix, concurrency: 1 },
      ),
  );
}

export async function closeAll(items: readonly { close: () => Promise<void> }[]): Promise<void> {
  await Promise.all(items.map((item) => item.close()));
}

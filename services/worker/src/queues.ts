import { LIMITS } from "@citeladder/core";
import { Queue, Worker, type ConnectionOptions, type JobsOptions } from "bullmq";
import {
  JOB_NAMES,
  runJob,
  type ChainInput,
  type Enqueue,
  type EnqueueFollowUp,
  type JobDeps,
  type JobName,
} from "./jobs.ts";

export const QUEUE_NAMES = ["ingest", "pipeline", "agents", "actions", "connections", "competitors"] as const;
export type QueueName = (typeof QUEUE_NAMES)[number];

const QUEUE_OF: Readonly<Record<JobName, QueueName>> = {
  ingest_shopify: "ingest",
  ingest_ads: "ingest",
  ingest_wait: "ingest",
  pull_source: "ingest",
  test_source: "connections",
  pull_engines: "ingest",
  pull_citeladder: "ingest",
  pull_competitor_ads: "competitors",
  update_segments: "pipeline",
  attribute_flows: "pipeline",
  check_connections: "connections",
  refresh: "pipeline",
  match_orders: "pipeline",
  agent_run: "agents",
  skill_run: "agents",
  tag_competitor_ad: "agents",
  actions_sweep: "actions",
  execute_action: "actions",
  measure_action: "actions",
  ingest_amazon_sp: "ingest",
  evaluate_alerts: "connections",
  daily_summary: "connections",
  send_team_messages: "connections",
  pull_ga4: "ingest",
};

const CONCURRENCY: Readonly<Record<QueueName, number>> = {
  ingest: 1,
  pipeline: 1,
  agents: 2,
  actions: 2,
  connections: 1,
  competitors: 1,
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
    removeOnFail: { age: 30 * 86_400, count: LIMITS.failedJobsKept },
  };
}

export function createQueues(settings: QueueSettings): Queues {
  const make = (name: QueueName) =>
    new Queue(name, {
      connection: settings.connection,
      prefix: settings.prefix,
      defaultJobOptions: jobOptions(settings),
    });
  return {
    ingest: make("ingest"),
    pipeline: make("pipeline"),
    agents: make("agents"),
    actions: make("actions"),
    connections: make("connections"),
    competitors: make("competitors"),
  };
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

export function queueFollowUp(queues: Queues): EnqueueFollowUp {
  return async (job) => {
    const delay = "delayMs" in job ? job.delayMs : 0;
    await queueFor(queues, job.name).add(job.name, job.payload, { jobId: job.jobId, delay });
  };
}

const jobNames = new Set<string>(JOB_NAMES);

function isJobName(name: string): name is JobName {
  return jobNames.has(name);
}

export function createWorkers(
  settings: QueueSettings,
  deps: Omit<JobDeps, "enqueue" | "followUp">,
  queues: Queues,
): readonly Worker[] {
  const full: JobDeps = { ...deps, enqueue: queueEnqueue(queues), followUp: queueFollowUp(queues) };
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
            retried: job.attemptsStarted > 1,
          });
        },
        { connection: settings.connection, prefix: settings.prefix, concurrency: CONCURRENCY[queue] },
      ),
  );
}

export async function closeAll(items: readonly { close: () => Promise<void> }[]): Promise<void> {
  await Promise.all(items.map((item) => item.close()));
}

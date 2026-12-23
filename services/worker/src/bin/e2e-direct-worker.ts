import { CONNECTION_QUEUE, directSourceJobSchema, TEST_SOURCE_JOB } from "@citeladder/core";
import { Queue, Worker, type ConnectionOptions } from "bullmq";
import { pullSource, testSource, type DirectJobDeps } from "../direct-sources.ts";

const LOAD_QUEUE = "ingest";
type Settings = { readonly connection: ConnectionOptions; readonly prefix: string };

export function createE2eDirectWorkers(
  settings: Settings,
  deps: Omit<DirectJobDeps, "enqueue" | "followUp">,
): readonly Worker[] {
  const loads = new Queue(LOAD_QUEUE, settings);
  const full: DirectJobDeps = {
    ...deps,
    enqueue: () => Promise.resolve(),
    followUp: async (job) => {
      await loads.add(job.name, job.payload, { jobId: job.jobId, delay: "delayMs" in job ? job.delayMs : 0 });
    },
  };
  const tests = new Worker(
    CONNECTION_QUEUE,
    async (job) =>
      job.name === TEST_SOURCE_JOB
        ? testSource(full, { id: job.id ?? job.name, job: directSourceJobSchema.parse(job.data) })
        : { skipped: job.name },
    settings,
  );
  const loader = new Worker(
    LOAD_QUEUE,
    async (job) =>
      job.name === "pull_source"
        ? pullSource(full, { id: job.id ?? job.name, payload: job.data, retried: job.attemptsStarted > 1 })
        : { skipped: job.name },
    settings,
  );
  loader.on("closed", () => void loads.close());
  return [tests, loader];
}

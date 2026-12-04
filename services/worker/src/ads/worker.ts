import {
  AD_COPY_JOB,
  AD_GENERATE_JOB,
  AD_QUEUE,
  adCopyPayloadSchema,
  adGeneratePayloadSchema,
  type AdCopyResult,
  type AdGenerateResult,
} from "@citeladder/core";
import { assetStoreFromEnv } from "@citeladder/adapters/asset-store";
import { createAdWriter } from "@citeladder/agent-runtime";
import type { Logger } from "@citeladder/core";
import type { Database } from "@citeladder/db";
import { Worker, type ConnectionOptions } from "bullmq";
import { runAdCopy, runAdGenerate, type AdJobDeps } from "./jobs.ts";

export function runAdJob(
  deps: AdJobDeps,
  job: { readonly name: string; readonly data: unknown },
): Promise<AdCopyResult | AdGenerateResult> {
  switch (job.name) {
    case AD_COPY_JOB:
      return runAdCopy(deps, adCopyPayloadSchema.parse(job.data));
    case AD_GENERATE_JOB:
      return runAdGenerate(deps, adGeneratePayloadSchema.parse(job.data));
    default:
      throw new Error(`unknown ad job ${job.name}`);
  }
}

export function createAdWorker(
  settings: { readonly connection: ConnectionOptions; readonly prefix: string },
  deps: AdJobDeps,
): Worker {
  return new Worker(AD_QUEUE, (job) => runAdJob(deps, job), {
    connection: settings.connection,
    prefix: settings.prefix,
    concurrency: 1,
  });
}

export function adJobDepsFromEnv(
  db: Database,
  input: { readonly env: NodeJS.ProcessEnv; readonly logger: Logger },
): AdJobDeps {
  return {
    db,
    writer: createAdWriter(input.env),
    store: assetStoreFromEnv(input.env, fetch),
    env: input.env,
    fetch,
    logger: input.logger,
    now: () => new Date(),
  };
}

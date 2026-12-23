import {
  AD_COPY_JOB,
  AD_GENERATE_JOB,
  AD_QUEUE,
  AD_SETS_JOB,
  AD_VISUAL_QUEUE,
  adCopyPayloadSchema,
  adGeneratePayloadSchema,
  adSetsPayloadSchema,
  CREATOR_SCRIPT_JOB,
  creatorScriptPayloadSchema,
  type AdCopyResult,
  type AdGenerateResult,
  type AdSetsResult,
  type CreatorScriptResult,
  type Logger,
} from "@citeladder/core";
import { assetStoreFromEnv } from "@citeladder/adapters/asset-store";
import { memoryLedger } from "@citeladder/adapters/kit";
import { metaAdsTargetFromEnv } from "@citeladder/adapters/meta-ads";
import { createAdWriter, type AgentRuntime, type WriterRunRecord } from "@citeladder/agent-runtime";
import { loadSecret, schema, type Database } from "@citeladder/db";
import { Worker, type ConnectionOptions } from "bullmq";
import { setTimeout } from "node:timers/promises";
import { boxFromEnv } from "../secret-env.ts";
import { configured } from "../configured.ts";
import { runAdSetsCheck } from "./ad-sets.ts";
import { runCreatorScript } from "./creator-script.ts";
import { runAdCopy, runAdGenerate, type AdJobDeps } from "./jobs.ts";

export function runAdJob(
  deps: AdJobDeps,
  job: { readonly name: string; readonly data: unknown },
): Promise<AdCopyResult | AdGenerateResult | AdSetsResult | CreatorScriptResult> {
  switch (job.name) {
    case AD_COPY_JOB:
      return runAdCopy(deps, adCopyPayloadSchema.parse(job.data));
    case AD_GENERATE_JOB:
      return runAdGenerate(deps, adGeneratePayloadSchema.parse(job.data));
    case CREATOR_SCRIPT_JOB:
      return runCreatorScript(deps, creatorScriptPayloadSchema.parse(job.data));
    case AD_SETS_JOB:
      return runAdSetsCheck(deps, adSetsPayloadSchema.parse(job.data));
    default:
      throw new Error(`unknown ad job ${job.name}`);
  }
}

export function createAdVisualWorker(
  settings: { readonly connection: ConnectionOptions; readonly prefix: string },
  deps: AdJobDeps,
): Worker {
  return new Worker(AD_VISUAL_QUEUE, (job) => runAdJob(deps, job), {
    connection: settings.connection,
    prefix: settings.prefix,
    concurrency: 1,
    maxStalledCount: 0,
  });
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

export function auditWriterRun(db: Database, logger: Logger): (record: WriterRunRecord) => Promise<void> {
  return async (record) => {
    const write = db.insert(schema.auditLog).values({
      actor: "agent",
      verb: `agent.${record.task}`,
      target: `client:${record.clientId}`,
      payload: {
        run_id: record.runId,
        status: record.status,
        tokens_in: record.tokensIn,
        tokens_out: record.tokensOut,
        cost_usd_micros: record.costUsdMicros,
        transcript_ref: record.transcriptRef,
        error: record.error,
      },
    });
    await write.catch((error: unknown) => {
      logger.error("writer run not audited", { client: record.clientId, run: record.runId, error: String(error) });
    });
  };
}

export function storedSecretReader(db: Database, env: NodeJS.ProcessEnv): (name: string) => Promise<string | null> {
  const box = boxFromEnv(env);
  return (name) => (box === null ? Promise.resolve(null) : loadSecret(db, { box, name }));
}

export function adJobDepsFromEnv(
  db: Database,
  input: { readonly env: NodeJS.ProcessEnv; readonly logger: Logger; readonly runtime: AgentRuntime },
): AdJobDeps {
  return {
    db,
    writer: createAdWriter(input.runtime, { onRun: auditWriterRun(db, input.logger) }),
    store: assetStoreFromEnv(input.env, fetch),
    secret: storedSecretReader(db, input.env),
    meta: (clientSlug) =>
      configured(() => {
        const settings = { fetch, logger: input.logger, now: () => new Date() };
        const target = metaAdsTargetFromEnv(input.env, { clientSlug, settings });
        return target === null ? null : { ...target, ledger: memoryLedger() };
      }),
    fetch,
    sleep: setTimeout,
    logger: input.logger,
    now: () => new Date(),
  };
}

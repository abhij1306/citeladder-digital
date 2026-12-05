import { memoryLedger, type Fetch } from "@citeladder/adapters/kit";
import {
  CAMPAIGN_WRITE_JOB,
  ENGINE_WRITE_QUEUE,
  engineWriteAudit,
  FLOW_WRITE_JOB,
  LIMITS,
  parseEngineWrite,
  SEGMENT_WRITE_JOB,
  type EngineWriteOutcome,
  type EngineWriteRequest,
  type FlowWritePayload,
  type Logger,
} from "@citeladder/core";
import { activeClientById, flowByRef, schema, type Database } from "@citeladder/db";
import { Worker, type ConnectionOptions } from "bullmq";
import {
  storedEmailConsent,
  writeCampaign,
  writeFlow,
  writeSegment,
  type EngineWriteDeps,
  type WriteClient,
} from "./writes.ts";

const INACTIVE: EngineWriteOutcome = { kind: "refused", note: "This client is not active." };
const STALE: EngineWriteOutcome = {
  kind: "refused",
  note: "the change waited too long for the worker and was not applied. Send it again if it is still wanted",
};

async function flowWrite(deps: EngineWriteDeps, input: { client: WriteClient; payload: FlowWritePayload }) {
  const flow = await flowByRef(deps.db, { clientId: input.client.id, flowRef: input.payload.flowRef });
  if (flow === undefined) return { kind: "refused", note: "This flow is no longer in the client's list." } as const;
  return writeFlow(deps, { client: input.client, flow, change: input.payload.change });
}

function execute(
  deps: EngineWriteDeps,
  input: { client: WriteClient; request: EngineWriteRequest },
): Promise<EngineWriteOutcome> {
  const { client, request } = input;
  switch (request.job) {
    case CAMPAIGN_WRITE_JOB:
      return writeCampaign(deps, { client, ref: request.payload.ref, change: request.payload.change });
    case FLOW_WRITE_JOB:
      return flowWrite(deps, { client, payload: request.payload });
    case SEGMENT_WRITE_JOB:
      return writeSegment(deps, { clientId: client.id, segment: request.payload.segment });
    default: {
      const unreachable: never = request;
      return unreachable;
    }
  }
}

async function guardedOutcome(deps: EngineWriteDeps, request: EngineWriteRequest): Promise<EngineWriteOutcome> {
  const waitedMs = deps.now().getTime() - new Date(request.payload.requestedAt).getTime();
  if (waitedMs > LIMITS.engineWriteMaxAgeSeconds * 1_000) return STALE;
  const client = await activeClientById(deps.db, request.payload.clientId);
  if (client === undefined) return INACTIVE;
  return execute(deps, { client: { id: client.id, timeZone: client.timezone }, request });
}

export async function runEngineWrite(
  deps: EngineWriteDeps,
  job: { readonly name: string; readonly data: unknown },
): Promise<EngineWriteOutcome> {
  const request = parseEngineWrite(job);
  const scope = { job: request.job, clientId: request.payload.clientId };
  deps.logger.info("engine write started", scope);
  const outcome = await guardedOutcome(deps, request);
  const audit = engineWriteAudit(request);
  await deps.db.insert(schema.auditLog).values({
    actor: request.payload.actor,
    verb: audit.verb,
    target: audit.target,
    payload: { outcome: outcome.kind, ...audit.detail },
  });
  deps.logger.info("engine write finished", {
    ...scope,
    outcome: outcome.kind,
    applied: outcome.kind === "applied" ? 1 : 0,
  });
  return outcome;
}

export function createEngineWriteWorker(
  settings: { readonly connection: ConnectionOptions; readonly prefix: string },
  deps: EngineWriteDeps,
): Worker {
  return new Worker(ENGINE_WRITE_QUEUE, (job) => runEngineWrite(deps, job), {
    connection: settings.connection,
    prefix: settings.prefix,
    concurrency: 2,
  });
}

export function engineWriteDepsFromEnv(
  db: Database,
  input: {
    readonly env: NodeJS.ProcessEnv;
    readonly logger: Logger;
    readonly contactKeySecret: string | null;
    readonly fetch: Fetch;
  },
): EngineWriteDeps {
  return {
    db,
    env: input.env,
    fetch: input.fetch,
    logger: input.logger,
    ledger: memoryLedger(),
    now: () => new Date(),
    emailConsent: storedEmailConsent(db, input.contactKeySecret),
  };
}

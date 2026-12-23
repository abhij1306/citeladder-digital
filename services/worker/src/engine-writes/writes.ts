import type { Fetch, IdempotencyLedger, WriteResult } from "@citeladder/adapters/kit";
import {
  listmonkHttpFromEnv,
  pauseCampaign,
  scheduleCampaign,
  sendTest,
  type EmailConsentCheck,
  type ListmonkConfig,
} from "@citeladder/adapters/listmonk";
import { n8nHttpFromEnv, setActive, updateParams, type N8nConfig } from "@citeladder/adapters/n8n";
import { createSegment, twentyHttpFromEnv, type SegmentFilter } from "@citeladder/adapters/twenty";
import {
  describeError,
  localTimeToInstant,
  type CampaignChange,
  type CampaignRef,
  type EngineWriteOutcome,
  type FlowChangeRequest,
  type Logger,
  type NewSegment,
} from "@citeladder/core";
import {
  cleanTablesFor,
  consentGate,
  contactKeyer,
  recordFlowChange,
  recordSegment,
  type Database,
  type FlowChange,
  type FlowRow,
} from "@citeladder/db";
import { updateSegmentMembership } from "../writers/segments.ts";

export type EngineWriteDeps = {
  readonly db: Database;
  readonly env: NodeJS.ProcessEnv;
  readonly fetch: Fetch;
  readonly logger: Logger;
  readonly now: () => Date;
  readonly ledger: IdempotencyLedger;
  readonly emailConsent: (clientId: string) => EmailConsentCheck;
};

export type WriteClient = { readonly id: string; readonly timeZone: string };

export const NOBODY_CONSENTED: EmailConsentCheck = { withoutEmailConsent: (emails) => Promise.resolve(emails.length) };

export function storedEmailConsent(db: Database, secret: string | null): (clientId: string) => EmailConsentCheck {
  return (clientId) =>
    secret === null
      ? NOBODY_CONSENTED
      : consentGate({ db, tables: cleanTablesFor(clientId), contactKey: contactKeyer(secret, clientId) });
}

function failed(deps: EngineWriteDeps, input: { engine: string; clientId: string; error: unknown }) {
  deps.logger.error(`${input.engine} write failed`, {
    clientId: input.clientId,
    error: input.error instanceof Error ? input.error.message : String(input.error),
  });
  return { kind: "failed" } as const;
}

function listmonkChange(
  cfg: ListmonkConfig,
  input: { campaignId: number; change: CampaignChange; consent: EmailConsentCheck },
): Promise<WriteResult> {
  const { campaignId, change } = input;
  switch (change.verb) {
    case "schedule": {
      const sendAt = localTimeToInstant(change.at, cfg.timeZone) ?? cfg.now();
      return scheduleCampaign(cfg, { campaignId, sendAt, idempotencyKey: change.key }, input.consent);
    }
    case "pause":
      return pauseCampaign(cfg, { campaignId, idempotencyKey: change.key });
    case "test":
      return sendTest(cfg, { campaignId, to: change.to, idempotencyKey: change.key });
    default: {
      const unreachable: never = change;
      return unreachable;
    }
  }
}

function isPast(change: CampaignChange, input: { timeZone: string; now: Date }): boolean {
  if (change.verb !== "schedule") return false;
  const sendAt = localTimeToInstant(change.at, input.timeZone);
  return sendAt === null || sendAt.getTime() <= input.now.getTime();
}

export type CampaignWrite = {
  readonly client: WriteClient;
  readonly ref: CampaignRef;
  readonly change: CampaignChange;
};

export async function writeCampaign(deps: EngineWriteDeps, request: CampaignWrite): Promise<EngineWriteOutcome> {
  if (request.ref.platform !== "email") return { kind: "unsupported" };
  if (isPast(request.change, { timeZone: request.client.timeZone, now: deps.now() })) return { kind: "past" };
  const http = listmonkHttpFromEnv(deps.env, deps);
  if (http === null) return { kind: "not_connected" };
  if (!/^\d+$/.test(request.ref.campaignId)) {
    return { kind: "refused", note: "This campaign is not in the client's Listmonk." };
  }
  const cfg: ListmonkConfig = {
    http,
    clientSlug: request.client.id,
    timeZone: request.client.timeZone,
    now: deps.now,
    ledger: deps.ledger,
  };
  try {
    return await listmonkChange(cfg, {
      campaignId: Number(request.ref.campaignId),
      change: request.change,
      consent: deps.emailConsent(request.client.id),
    });
  } catch (error) {
    return failed(deps, { engine: "listmonk", clientId: request.client.id, error });
  }
}

export type FlowWrite = {
  readonly client: WriteClient;
  readonly flow: Pick<FlowRow, "flowRef" | "workflowId">;
  readonly change: FlowChangeRequest;
};

function applyFlowChange(cfg: N8nConfig, input: Omit<FlowWrite, "client">): Promise<WriteResult> {
  const { change, flow } = input;
  switch (change.kind) {
    case "active":
      return setActive(cfg, { workflowId: flow.workflowId, active: change.active, idempotencyKey: change.key });
    case "params":
      return updateParams(cfg, {
        workflowId: flow.workflowId,
        expected: change.expected,
        params: change.params,
        idempotencyKey: change.key,
      });
    default: {
      const unreachable: never = change;
      return unreachable;
    }
  }
}

function storedFlowChange(change: FlowChangeRequest): FlowChange {
  return change.kind === "active"
    ? { kind: "active", active: change.active }
    : { kind: "params", params: change.params };
}

export async function writeFlow(deps: EngineWriteDeps, request: FlowWrite): Promise<EngineWriteOutcome> {
  const http = n8nHttpFromEnv(deps.env, deps);
  if (http === null) return { kind: "not_connected" };
  const cfg: N8nConfig = { http, clientSlug: request.client.id, timeZone: request.client.timeZone, now: deps.now };
  try {
    const result = await applyFlowChange(cfg, request);
    if (result.kind === "applied" || result.kind === "unchanged") {
      await recordFlowChange(deps.db, {
        clientId: request.client.id,
        flowRef: request.flow.flowRef,
        change: storedFlowChange(request.change),
      });
    }
    return result;
  } catch (error) {
    return failed(deps, { engine: "n8n", clientId: request.client.id, error });
  }
}

export function segmentFilters(segment: NewSegment): SegmentFilter[] {
  switch (segment.who) {
    case "email":
      return [{ field: "emailOptIn", subField: null, operand: "IS", value: "true" }];
    case "whatsapp":
      return [{ field: "whatsappOptIn", subField: null, operand: "IS", value: "true" }];
    case "city":
      return [{ field: "city", subField: null, operand: "IS", value: segment.city }];
    default: {
      const unreachable: never = segment;
      return unreachable;
    }
  }
}

function refuseContactKey(): string {
  throw new Error("segment creation reads no contacts");
}

export async function writeSegment(
  deps: EngineWriteDeps,
  request: { readonly clientId: string; readonly segment: NewSegment },
): Promise<EngineWriteOutcome> {
  const http = twentyHttpFromEnv(deps.env, { clientSlug: request.clientId, settings: deps });
  if (http === null) return { kind: "not_connected" };
  const filters = segmentFilters(request.segment);
  try {
    const result = await createSegment(
      { http, contactKey: refuseContactKey },
      { name: request.segment.name, filters, idempotencyKey: request.segment.key },
    );
    if (result.kind === "applied" || result.kind === "unchanged") {
      await recordSegment(deps.db, {
        clientId: request.clientId,
        segment: { segmentId: result.ref, name: request.segment.name, rule: { kind: "filters", filters } },
      });
      await updateSegmentMembership(deps.db, { clientId: request.clientId, segmentIds: [result.ref] }).catch(
        (error: unknown) =>
          deps.logger.warn("segment membership not updated", {
            clientId: request.clientId,
            error: describeError(error),
          }),
      );
    }
    return result;
  } catch (error) {
    return failed(deps, { engine: "twenty", clientId: request.clientId, error });
  }
}

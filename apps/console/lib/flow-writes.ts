import type { Fetch, WriteResult } from "@citeladder/adapters/kit";
import { n8nHttpFromEnv, setActive, updateParams, type N8nConfig } from "@citeladder/adapters/n8n";
import type { Logger } from "@citeladder/core";
import { recordFlowChange, type Database, type FlowChange, type FlowRow } from "@citeladder/db";
import type { FlowChangeRequest } from "./flow-params";

export type FlowOutcome = WriteResult | { readonly kind: "not_connected" } | { readonly kind: "failed" };

export type FlowDeps = {
  readonly env: NodeJS.ProcessEnv;
  readonly fetch: Fetch;
  readonly logger: Logger;
  readonly db: Database;
  readonly now: () => Date;
};

export type FlowWrite = {
  readonly client: { readonly id: string; readonly timeZone: string };
  readonly flow: Pick<FlowRow, "flowRef" | "workflowId">;
  readonly change: FlowChangeRequest;
};

function applyChange(cfg: N8nConfig, input: Omit<FlowWrite, "client">): Promise<WriteResult> {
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

function stored(change: FlowChangeRequest): FlowChange {
  return change.kind === "active"
    ? { kind: "active", active: change.active }
    : { kind: "params", params: change.params };
}

export async function writeFlow(deps: FlowDeps, request: FlowWrite): Promise<FlowOutcome> {
  const http = n8nHttpFromEnv(deps.env, deps);
  if (http === null) return { kind: "not_connected" };
  const cfg: N8nConfig = { http, clientSlug: request.client.id, timeZone: request.client.timeZone, now: deps.now };
  try {
    const result = await applyChange(cfg, request);
    if (result.kind === "applied" || result.kind === "unchanged") {
      await recordFlowChange(deps.db, {
        clientId: request.client.id,
        flowRef: request.flow.flowRef,
        change: stored(request.change),
      });
    }
    return result;
  } catch (error) {
    deps.logger.error("n8n flow write failed", {
      clientId: request.client.id,
      change: request.change.kind,
      error: error instanceof Error ? error.message : String(error),
    });
    return { kind: "failed" };
  }
}

import { LIMITS, localDate } from "@citeladder/core";
import {
  blankToNull,
  engineHttp,
  health,
  isNotFound,
  parseBaseUrl,
  requestJson,
  type Adapter,
  type EngineHttp,
  type HttpSettings,
  type WriteResult,
} from "../kit/index.ts";
import {
  createdWorkflowSchema,
  executionsResponseSchema,
  flowStaticSchema,
  tagsAssignedSchema,
  tagsResponseSchema,
  workflowSchema,
  workflowsResponseSchema,
  type CredentialRole,
  type FlowParamValue,
  type FlowSettings,
  type FlowTemplate,
  type N8nExecution,
  type N8nNodeRun,
  type N8nWorkflow,
} from "./schemas.ts";
import {
  buildWorkflow,
  flowRefFor,
  parseParams,
  WEBHOOK_NODE_TYPE,
  webhookPath,
  type TemplateWorkflow,
} from "./templates.ts";

export type N8nConfig = {
  readonly http: EngineHttp;
  readonly clientSlug: string;
  readonly timeZone: string;
  readonly now: () => Date;
};

export type FlowStepDay = {
  readonly kind: "step_day";
  readonly flowRef: string;
  readonly stepRef: string;
  readonly date: string;
  readonly entered: number;
  readonly completed: number;
};

export type FlowSummary = {
  readonly workflowId: string;
  readonly flowRef: string;
  readonly name: string;
  readonly active: boolean;
  readonly template: FlowTemplate | null;
  readonly params: Readonly<Record<string, unknown>> | null;
  readonly webhookPath: string | null;
};

export const PAGE_SIZE = "250";
const DAY_MS = 86_400_000;
const API = "/api/v1";

export function clientTag(slug: string): string {
  return `client:${slug}`;
}

export function n8nHttpFromEnv(env: NodeJS.ProcessEnv, settings: HttpSettings): EngineHttp | null {
  const baseUrl = blankToNull(env["N8N_BASE_URL"]);
  const key = blankToNull(env["N8N_API_KEY"]);
  if (baseUrl === null || key === null) return null;
  return engineHttp(
    { engine: "n8n", baseUrl: parseBaseUrl("N8N_BASE_URL", baseUrl), headers: { "x-n8n-api-key": key } },
    settings,
  );
}

type Page<T> = { readonly rows: readonly T[]; readonly next: string | null };

async function eachPage<T>(
  fetchPage: (cursor: string | null) => Promise<Page<T>>,
  visit: (rows: readonly T[]) => void,
): Promise<void> {
  const step = async (cursor: string | null, page: number): Promise<void> => {
    const result = await fetchPage(cursor);
    visit(result.rows);
    if (result.next === null || result.rows.length === 0 || page >= LIMITS.engineListPages) return;
    await step(result.next, page + 1);
  };
  await step(null, 1);
}

function cursorQuery(cursor: string | null): (readonly [string, string])[] {
  return cursor === null ? [] : [["cursor", cursor]];
}

function ownedBy(workflow: Pick<N8nWorkflow, "tags">, slug: string): boolean {
  return workflow.tags.some((tag) => tag.name === clientTag(slug));
}

async function clientWorkflows(cfg: N8nConfig): Promise<N8nWorkflow[]> {
  const workflows: N8nWorkflow[] = [];
  await eachPage(
    async (cursor) => {
      const response = await requestJson(cfg.http, {
        method: "GET",
        path: `${API}/workflows`,
        query: [["tags", clientTag(cfg.clientSlug)], ["limit", PAGE_SIZE], ...cursorQuery(cursor)],
        schema: workflowsResponseSchema,
      });
      return { rows: response.data, next: response.nextCursor };
    },
    (rows) => workflows.push(...rows.filter((workflow) => ownedBy(workflow, cfg.clientSlug))),
  );
  return workflows;
}

function flowStatic(workflow: N8nWorkflow) {
  const parsed = flowStaticSchema.safeParse(workflow.staticData);
  return parsed.success ? parsed.data : null;
}

function flowRefOf(workflow: N8nWorkflow): string {
  return flowStatic(workflow)?.global.flow_ref ?? workflow.id;
}

function summary(workflow: N8nWorkflow): FlowSummary {
  const data = flowStatic(workflow);
  const webhook = workflow.nodes.find((node) => node.type === WEBHOOK_NODE_TYPE);
  const path = webhook?.parameters["path"];
  return {
    workflowId: workflow.id,
    flowRef: flowRefOf(workflow),
    name: workflow.name,
    active: workflow.active,
    template: data?.global.template ?? null,
    params: data?.global.params ?? null,
    webhookPath: typeof path === "string" ? path : null,
  };
}

export async function listFlows(cfg: N8nConfig): Promise<FlowSummary[]> {
  return (await clientWorkflows(cfg)).map(summary);
}

function itemsOut(run: N8nNodeRun): number {
  return (run.data?.main ?? []).reduce((sum, output) => sum + (output?.length ?? 0), 0);
}

type StepTally = { entered: number; completed: number };

function tallyExecution(
  tally: Map<string, FlowStepDay & StepTally>,
  input: {
    readonly execution: N8nExecution;
    readonly flowRef: string;
    readonly from: string;
    readonly timeZone: string;
  },
): void {
  const runData = input.execution.data?.resultData.runData ?? {};
  for (const [stepRef, runs] of Object.entries(runData)) {
    for (const run of runs) {
      const date = localDate(new Date(run.startTime), input.timeZone);
      if (date < input.from) continue;
      const key = `${stepRef}\u0000${date}`;
      const entry = tally.get(key) ?? {
        kind: "step_day" as const,
        flowRef: input.flowRef,
        stepRef,
        date,
        entered: 0,
        completed: 0,
      };
      entry.entered += 1;
      if (run.executionStatus === "success" && itemsOut(run) > 0) entry.completed += 1;
      tally.set(key, entry);
    }
  }
}

async function tallyWorkflow(
  cfg: N8nConfig,
  input: { readonly workflow: N8nWorkflow; readonly startedAfter: Date; readonly from: string },
): Promise<FlowStepDay[]> {
  const flowRef = flowRefOf(input.workflow);
  const tally = new Map<string, FlowStepDay & StepTally>();
  await eachPage(
    async (cursor) => {
      const response = await requestJson(cfg.http, {
        method: "GET",
        path: `${API}/executions`,
        query: [
          ["workflowId", input.workflow.id],
          ["includeData", "true"],
          ["redactExecutionData", "true"],
          ["startedAfter", input.startedAfter.toISOString()],
          ["limit", String(LIMITS.flowExecutionsPerPage)],
          ...cursorQuery(cursor),
        ],
        schema: executionsResponseSchema,
      });
      return { rows: response.data, next: response.nextCursor };
    },
    (rows) => {
      for (const execution of rows) {
        tallyExecution(tally, { execution, flowRef, from: input.from, timeZone: cfg.timeZone });
      }
    },
  );
  return [...tally.values()];
}

function waitSeconds(params: Readonly<Record<string, unknown>>): number {
  const waits = Object.entries(params).filter(([key]) => key.endsWith("_after_seconds"));
  return waits.reduce((sum, [, value]) => sum + (typeof value === "number" ? value : 0), 0);
}

function flowSpanMs(workflow: N8nWorkflow): number {
  const global = flowStatic(workflow)?.global;
  const seconds = Math.max(waitSeconds(global?.params ?? {}), global?.lookback_seconds ?? 0);
  return seconds * 1_000 + LIMITS.flowExecutionLookbackDays * DAY_MS;
}

function mergeDays(days: readonly FlowStepDay[]): FlowStepDay[] {
  const merged = new Map<string, FlowStepDay>();
  for (const day of days) {
    const key = `${day.flowRef}\u0000${day.stepRef}\u0000${day.date}`;
    const seen = merged.get(key);
    merged.set(
      key,
      seen === undefined
        ? day
        : { ...seen, entered: seen.entered + day.entered, completed: seen.completed + day.completed },
    );
  }
  return [...merged.values()];
}

async function* pull(cfg: N8nConfig, since: Date): AsyncGenerator<FlowStepDay> {
  const from = localDate(since, cfg.timeZone);
  const workflows = await clientWorkflows(cfg);
  const days = await Promise.all(
    workflows.map((workflow) =>
      tallyWorkflow(cfg, { workflow, startedAfter: new Date(since.getTime() - flowSpanMs(workflow)), from }),
    ),
  );
  yield* mergeDays(days.flat()).toSorted(
    (a, b) => a.flowRef.localeCompare(b.flowRef) || a.stepRef.localeCompare(b.stepRef) || a.date.localeCompare(b.date),
  );
}

type Scoped =
  { readonly kind: "found"; readonly workflow: N8nWorkflow } | Extract<WriteResult, { kind: "drifted" | "refused" }>;

async function scopedWorkflow(cfg: N8nConfig, workflowId: string): Promise<Scoped> {
  try {
    const workflow = await requestJson(cfg.http, {
      method: "GET",
      path: `${API}/workflows/${encodeURIComponent(workflowId)}`,
      schema: workflowSchema,
    });
    if (!ownedBy(workflow, cfg.clientSlug)) {
      return { kind: "refused", note: `flow ${workflowId} is not tagged ${clientTag(cfg.clientSlug)}` };
    }
    return { kind: "found", workflow };
  } catch (error) {
    if (isNotFound(error)) return { kind: "drifted", note: `flow ${workflowId} no longer exists in n8n` };
    throw error;
  }
}

export type SetActive = { readonly workflowId: string; readonly active: boolean; readonly idempotencyKey: string };

export async function setActive(cfg: N8nConfig, input: SetActive): Promise<WriteResult> {
  const scoped = await scopedWorkflow(cfg, input.workflowId);
  if (scoped.kind !== "found") return scoped;
  const ref = scoped.workflow.id;
  if (scoped.workflow.active === input.active) return { kind: "unchanged", ref };
  await requestJson(cfg.http, {
    method: "POST",
    path: `${API}/workflows/${encodeURIComponent(ref)}/${input.active ? "activate" : "deactivate"}`,
    body: {},
    idempotencyKey: input.idempotencyKey,
    schema: workflowSchema.pick({ id: true, active: true }),
  });
  return { kind: "applied", ref };
}

export type UpdateParams = {
  readonly workflowId: string;
  readonly expected: Readonly<Record<string, FlowParamValue>>;
  readonly params: Readonly<Record<string, FlowParamValue>>;
  readonly idempotencyKey: string;
};

function driftNote(current: Readonly<Record<string, unknown>>, expected: UpdateParams["expected"]): string | null {
  const moved = Object.entries(expected).filter(([key, value]) => current[key] !== value);
  if (moved.length === 0) return null;
  return moved.map(([key, value]) => `${key} is ${String(current[key])}, expected ${String(value)}`).join("; ");
}

export async function updateParams(cfg: N8nConfig, input: UpdateParams): Promise<WriteResult> {
  const scoped = await scopedWorkflow(cfg, input.workflowId);
  if (scoped.kind !== "found") return scoped;
  const { workflow } = scoped;
  const data = flowStatic(workflow);
  if (data === null) return { kind: "refused", note: `flow ${workflow.id} was not created from a template` };
  const current = data.global.params;
  if (Object.entries(input.params).every(([key, value]) => current[key] === value)) {
    return { kind: "unchanged", ref: workflow.id };
  }
  const drift = driftNote(current, input.expected);
  if (drift !== null) return { kind: "drifted", note: `flow ${workflow.id}: ${drift}` };
  const next = parseParams(data.global.template, { ...current, ...input.params });
  if (next.kind === "invalid") return { kind: "refused", note: `flow ${workflow.id}: ${next.note}` };
  await requestJson(cfg.http, {
    method: "PUT",
    path: `${API}/workflows/${encodeURIComponent(workflow.id)}`,
    body: {
      name: workflow.name,
      nodes: workflow.nodes,
      connections: workflow.connections,
      settings: workflow.settings,
      staticData: {
        ...workflow.staticData,
        global: {
          ...data.global,
          params: next.params,
          lookback_seconds: Math.max(data.global.lookback_seconds ?? 0, waitSeconds(current), waitSeconds(next.params)),
        },
      },
    },
    idempotencyKey: input.idempotencyKey,
    schema: workflowSchema.pick({ id: true }),
  });
  return { kind: "applied", ref: workflow.id };
}

export type CreateFromTemplate = {
  readonly template: FlowTemplate;
  readonly segmentId: string;
  readonly settings: FlowSettings;
  readonly params: Readonly<Record<string, FlowParamValue>>;
  readonly credentials: Readonly<Record<CredentialRole, string>>;
  readonly idempotencyKey: string;
};

async function clientTagId(cfg: N8nConfig): Promise<string | null> {
  const tags: { id: string; name: string }[] = [];
  await eachPage(
    async (cursor) => {
      const response = await requestJson(cfg.http, {
        method: "GET",
        path: `${API}/tags`,
        query: [["limit", PAGE_SIZE], ...cursorQuery(cursor)],
        schema: tagsResponseSchema,
      });
      return { rows: response.data, next: response.nextCursor };
    },
    (rows) => tags.push(...rows),
  );
  return tags.find((tag) => tag.name === clientTag(cfg.clientSlug))?.id ?? null;
}

function sameValues(a: Readonly<Record<string, unknown>>, b: Readonly<Record<string, unknown>>): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].every((key) => a[key] === b[key]);
}

function sameConfig(existing: N8nWorkflow, wanted: TemplateWorkflow): boolean {
  const global = flowStatic(existing)?.global;
  if (global === undefined) return false;
  const target = wanted.staticData.global;
  return (
    global.template === target.template &&
    sameValues(global.params, target.params) &&
    sameValues(global.settings, target.settings)
  );
}

function ownedOrCreatedBy(workflow: N8nWorkflow, slug: string): boolean {
  return ownedBy(workflow, slug) || flowStatic(workflow)?.global.client === slug;
}

async function workflowsNamed(cfg: N8nConfig, name: string): Promise<N8nWorkflow[]> {
  const workflows: N8nWorkflow[] = [];
  await eachPage(
    async (cursor) => {
      const response = await requestJson(cfg.http, {
        method: "GET",
        path: `${API}/workflows`,
        query: [["name", name], ["limit", PAGE_SIZE], ...cursorQuery(cursor)],
        schema: workflowsResponseSchema,
      });
      return { rows: response.data, next: response.nextCursor };
    },
    (rows) => workflows.push(...rows.filter((workflow) => ownedOrCreatedBy(workflow, cfg.clientSlug))),
  );
  return workflows;
}

async function tagFlow(
  cfg: N8nConfig,
  input: { readonly workflowId: string; readonly tagId: string; readonly key: string },
) {
  await requestJson(cfg.http, {
    method: "PUT",
    path: `${API}/workflows/${encodeURIComponent(input.workflowId)}/tags`,
    body: [{ id: input.tagId }],
    idempotencyKey: input.key,
    schema: tagsAssignedSchema,
  });
}

export async function createFromTemplate(cfg: N8nConfig, input: CreateFromTemplate): Promise<WriteResult> {
  const flowRef = flowRefFor(input.template, input.segmentId);
  const usable = input.segmentId !== "" && input.segmentId === input.segmentId.trim();
  if (!usable || Buffer.byteLength(flowRef) > LIMITS.externalIdBytes) {
    return { kind: "refused", note: `flow ref "${flowRef}" is blank, padded or too long` };
  }
  const built = buildWorkflow(
    {
      clientSlug: cfg.clientSlug,
      template: input.template,
      credentials: input.credentials,
      path: webhookPath(cfg.clientSlug, input.template),
    },
    { name: flowRef, settings: input.settings, params: input.params },
  );
  if (built.kind === "invalid") return { kind: "refused", note: `flow ${flowRef}: ${built.note}` };
  const [existing, tagId] = await Promise.all([workflowsNamed(cfg, flowRef), clientTagId(cfg)]);
  if (tagId === null) return { kind: "refused", note: `n8n has no tag ${clientTag(cfg.clientSlug)}` };
  const same = existing.find((workflow) => flowRefOf(workflow) === flowRef);
  if (same !== undefined && !sameConfig(same, built.workflow)) {
    return { kind: "drifted", note: `flow ${same.id} (${flowRef}) exists with other params or settings` };
  }
  if (same !== undefined && ownedBy(same, cfg.clientSlug)) return { kind: "unchanged", ref: same.id };
  if (same !== undefined) {
    await tagFlow(cfg, { workflowId: same.id, tagId, key: input.idempotencyKey });
    return { kind: "applied", ref: same.id };
  }
  const created = await requestJson(cfg.http, {
    method: "POST",
    path: `${API}/workflows`,
    body: built.workflow,
    idempotencyKey: input.idempotencyKey,
    schema: createdWorkflowSchema,
  });
  await tagFlow(cfg, { workflowId: created.id, tagId, key: input.idempotencyKey });
  return { kind: "applied", ref: created.id };
}

export const n8n: Adapter<N8nConfig, FlowStepDay> = {
  kind: "n8n",
  health: (cfg) =>
    health(cfg.http, async () => {
      await requestJson(cfg.http, {
        method: "GET",
        path: `${API}/tags`,
        query: [["limit", "1"]],
        schema: tagsResponseSchema,
      });
      return "n8n API reachable";
    }),
  pull,
};

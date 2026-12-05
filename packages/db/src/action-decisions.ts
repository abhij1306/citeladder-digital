import {
  approvalPayloadSchema,
  measurementSchema,
  proposalSchema,
  type ActionStatus,
  type ExecutionInput,
  type Measurement,
  type Proposal,
} from "@citeladder/core";
import { and, desc, eq } from "drizzle-orm";
import { declineLaunch } from "./ad-launch.ts";
import type { Database } from "./connection.ts";
import { actionEvents, actions, auditLog } from "./schema.ts";

export const EDITABLE_FIELDS = ["amount_paise_month", "target_paise", "change_pct"] as const;
export type EditableField = (typeof EDITABLE_FIELDS)[number];
export type Edits = { readonly [Field in EditableField]?: number | undefined };

export function editableFields(proposal: Proposal): readonly EditableField[] {
  switch (proposal.type) {
    case "budget_shift":
      return ["amount_paise_month"];
    case "fix_price":
      return ["target_paise"];
    case "bid_change":
      return ["change_pct"];
    default:
      return [];
  }
}

const MARKETER_TYPES: ReadonlySet<Proposal["type"]> = new Set([
  "bid_change",
  "add_negative",
  "copy_change",
  "content_brief",
  "creative_brief",
  "investigate",
  "test_plan",
]);

export type DoneCheck = {
  readonly status: ActionStatus;
  readonly proposal: Proposal;
  readonly measurement: Measurement;
  readonly hasExecution: boolean;
};

function waitsForMarketer(input: DoneCheck): boolean {
  const { proposal } = input;
  switch (proposal.type) {
    case "retire_creative":
      return proposal.executor !== "meta_mcp";
    case "bid_change":
    case "add_negative":
      return proposal.executor !== "amazon_ads";
    case "fix_price":
    case "fix_listing":
      return input.measurement.query_id !== "open_feed_issues";
    case "segment_campaign":
      return !input.hasExecution;
    default:
      return MARKETER_TYPES.has(proposal.type);
  }
}

export function canMarkDone(input: DoneCheck): boolean {
  return input.status === "executing" && waitsForMarketer(input);
}

export type Decision =
  | {
      readonly kind: "approve";
      readonly note?: string | undefined;
      readonly edits?: Edits | undefined;
      readonly execution?: ExecutionInput | undefined;
    }
  | { readonly kind: "decline"; readonly reason: string; readonly note?: string | undefined }
  | { readonly kind: "done"; readonly note?: string | undefined };

export type DecisionInput = {
  readonly ref: { readonly clientId: string; readonly actionId: string };
  readonly actor: { readonly id: string; readonly email: string };
  readonly decision: Decision;
};

export type DecisionResult = "recorded" | "not_found" | "conflict" | "invalid" | "unreadable";

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
type Event = { readonly type: "approved" | "edited" | "declined" | "executed"; readonly payload: object };
type Plan = { readonly to: ActionStatus; readonly events: readonly Event[]; readonly proposal?: Proposal };

function withNote(note: string | undefined): { readonly note?: string } {
  return note === undefined ? {} : { note };
}

function approvePlan(proposal: Proposal, decision: Extract<Decision, { kind: "approve" }>): Plan | "invalid" {
  const approved: Event = {
    type: "approved",
    payload: {
      ...withNote(decision.note),
      ...(decision.execution === undefined ? {} : { execution: decision.execution }),
    },
  };
  const edits = EDITABLE_FIELDS.flatMap((field) => {
    const value = decision.edits?.[field];
    return value === undefined ? [] : [[field, value] as const];
  });
  if (edits.length === 0) return { to: "approved", events: [approved] };
  const allowed = editableFields(proposal);
  if (edits.some(([field]) => !allowed.includes(field))) return "invalid";
  const record = new Map<string, unknown>(Object.entries(proposal));
  const changed = edits.filter(([field, value]) => record.get(field) !== value);
  const next = proposalSchema.safeParse({ ...proposal, ...Object.fromEntries(changed) });
  if (!next.success) return "invalid";
  if (changed.length === 0) return { to: "approved", events: [approved] };
  const before = Object.fromEntries(changed.map(([field]) => [field, record.get(field)]));
  const edited: Event = { type: "edited", payload: { before, after: Object.fromEntries(changed) } };
  return { to: "approved", events: [edited, approved], proposal: next.data };
}

function planFor(current: DoneCheck, decision: Decision): Plan | "conflict" | "invalid" {
  switch (decision.kind) {
    case "approve":
      return current.status === "to_review" ? approvePlan(current.proposal, decision) : "conflict";
    case "decline":
      return current.status === "to_review"
        ? {
            to: "declined",
            events: [{ type: "declined", payload: { reason: decision.reason, ...withNote(decision.note) } }],
          }
        : "conflict";
    case "done":
      return canMarkDone(current)
        ? { to: "measuring", events: [{ type: "executed", payload: { by: "marketer", ...withNote(decision.note) } }] }
        : "conflict";
    default: {
      const unreachable: never = decision;
      return unreachable;
    }
  }
}

async function apply(tx: Tx, input: DecisionInput & { readonly at: Date }, plan: Plan) {
  const { at } = input;
  const { clientId, actionId } = input.ref;
  await tx
    .update(actions)
    .set({ status: plan.to, updatedAt: at, ...(plan.proposal === undefined ? {} : { proposal: plan.proposal }) })
    .where(and(eq(actions.clientId, clientId), eq(actions.id, actionId)));
  await tx.insert(actionEvents).values(
    plan.events.map((event, index) => ({
      clientId,
      actionId,
      type: event.type,
      actor: input.actor.id,
      payload: event.payload,
      at: new Date(at.getTime() + index),
    })),
  );
  await tx.insert(auditLog).values({
    actor: input.actor.email,
    verb: `action.${input.decision.kind}`,
    target: `action:${clientId}:${actionId}`,
    payload: { to: plan.to, events: plan.events.map((event) => event.type) },
  });
}

export function hasExecutionInput(payload: unknown): boolean {
  const parsed = approvalPayloadSchema.safeParse(payload);
  return parsed.success && parsed.data.execution !== undefined;
}

async function approvedWithExecution(tx: Tx, ref: DecisionInput["ref"]): Promise<boolean> {
  const [approved] = await tx
    .select({ payload: actionEvents.payload })
    .from(actionEvents)
    .where(
      and(
        eq(actionEvents.clientId, ref.clientId),
        eq(actionEvents.actionId, ref.actionId),
        eq(actionEvents.type, "approved"),
      ),
    )
    .orderBy(desc(actionEvents.at))
    .limit(1);
  return approved !== undefined && hasExecutionInput(approved.payload);
}

export function decideAction(db: Database, input: DecisionInput, at: Date): Promise<DecisionResult> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({ status: actions.status, proposal: actions.proposal, measurement: actions.measurement })
      .from(actions)
      .where(and(eq(actions.clientId, input.ref.clientId), eq(actions.id, input.ref.actionId)))
      .for("update");
    if (row === undefined) return "not_found";
    const proposal = proposalSchema.safeParse(row.proposal);
    const measurement = measurementSchema.safeParse(row.measurement);
    if (!proposal.success || !measurement.success) return "unreadable";
    const current: DoneCheck = {
      status: row.status,
      proposal: proposal.data,
      measurement: measurement.data,
      hasExecution: input.decision.kind === "done" && (await approvedWithExecution(tx, input.ref)),
    };
    const plan = planFor(current, input.decision);
    if (plan === "conflict" || plan === "invalid") return plan;
    await apply(tx, { ...input, at }, plan);
    if (plan.to === "declined" && proposal.data.type === "launch_ads") await declineLaunch(tx, input.ref);
    return "recorded";
  });
}

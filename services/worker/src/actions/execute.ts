import { scheduleWhatsappCampaign } from "@citeladder/adapters/chatwoot";
import type { WriteResult } from "@citeladder/adapters/kit";
import { scheduleCampaign } from "@citeladder/adapters/listmonk";
import { applyBudget, pauseAd, retireCreative, type MetaAdsConfig } from "@citeladder/adapters/meta-ads";
import { createFromTemplate, setActive, templateDefaults } from "@citeladder/adapters/n8n";
import { LIMITS, type ExecutionInput, type Logger } from "@citeladder/core";
import { cleanTablesFor, type Database } from "@citeladder/db";
import { z } from "zod";
import { clientTimeZone } from "../clients.ts";
import { consentGate } from "../consent.ts";
import { contactKeyer } from "../contact-key.ts";
import { budgetRefs, metaId, planFor, type Plan } from "./plan.ts";
import {
  addNote,
  approvedInput,
  latestEvents,
  loadAction,
  transition,
  type ActionRef,
  type Approval,
  type StoredAction,
} from "./store.ts";
import type { ExecutionTargets, ExecutionTargetSource } from "./targets.ts";
import { campaignStates } from "./warehouse.ts";

export type ActionDeps = {
  readonly db: Database;
  readonly executionTargets: ExecutionTargetSource;
  readonly contactKeySecret: string;
  readonly logger: Logger;
  readonly now: () => Date;
};

export type Counts = Readonly<Record<string, number | string>>;
export type Baseline = Readonly<Record<string, number | null>>;
type Step = { readonly write: string; readonly result: WriteResult };
type Outcome =
  | { readonly kind: "executed"; readonly steps: readonly Step[] }
  | {
      readonly kind: "aborted";
      readonly outcome: "drifted" | "refused" | "error";
      readonly note: string;
      readonly steps: readonly Step[];
    };

export const STARTED_NOTE = "execution_started";
const baselineSchema = z.record(z.string(), z.number().nullable());
const startedSchema = z.object({ kind: z.literal(STARTED_NOTE), baseline: baselineSchema });

export async function startedBaseline(db: Database, ref: ActionRef): Promise<Baseline | null> {
  const notes = await latestEvents(db, { ...ref, type: "note" });
  const started = notes.map((note) => startedSchema.safeParse(note.payload)).find((parsed) => parsed.success);
  return started?.data?.baseline ?? null;
}

async function baselineFor(deps: ActionDeps, input: { readonly clientId: string; readonly plan: Ready }) {
  const refs = budgetRefs(input.plan);
  const states = await campaignStates(deps.db, { clientId: input.clientId, refs });
  return Object.fromEntries(refs.map((ref) => [ref, states.get(ref)?.dailyBudgetPaise ?? null]));
}

function abortedAfter(steps: readonly Step[], result: Extract<WriteResult, { kind: "drifted" | "refused" }>): Outcome {
  const applied = steps.flatMap((step) => (step.result.kind === "applied" ? [step.write] : []));
  const note = applied.length === 0 ? result.note : `partly applied (${applied.join(", ")}): ${result.note}`;
  return { kind: "aborted", outcome: result.kind, note, steps };
}

type Write = readonly [string, () => Promise<WriteResult>];

async function applyInOrderStopOnDrift(writes: readonly Write[], prior: readonly Step[] = []): Promise<Outcome> {
  const steps: Step[] = [...prior];
  for (const [write, run] of writes) {
    const result = await run();
    steps.push({ write, result });
    if (result.kind === "drifted" || result.kind === "refused") return abortedAfter(steps, result);
  }
  return { kind: "executed", steps };
}

function refused(note: string): Outcome {
  return { kind: "aborted", outcome: "refused", note, steps: [] };
}

type Run = {
  readonly action: StoredAction;
  readonly targets: ExecutionTargets;
  readonly baseline: Baseline;
  readonly key: (step: string) => string;
};

function metaBudget(meta: MetaAdsConfig, run: Run, plan: Extract<Plan, { kind: "meta_budget" }>): Promise<Outcome> {
  const from = run.baseline[plan.from] ?? null;
  const to = run.baseline[plan.to] ?? null;
  const fromId = metaId(plan.from);
  const toId = metaId(plan.to);
  if (from === null || to === null || fromId === null || toId === null) {
    return Promise.resolve(refused("the last sync has no campaign daily budget for both campaigns"));
  }
  if (from - plan.dailyPaise <= 0) {
    return Promise.resolve(refused(`${plan.from} has ${from} paise a day, less than the ${plan.dailyPaise} to move`));
  }
  return applyInOrderStopOnDrift([
    [
      `applyBudget ${plan.from}`,
      () =>
        applyBudget(meta, {
          campaignId: fromId,
          dailyBudgetPaise: from - plan.dailyPaise,
          expectedPaise: from,
          idempotencyKey: run.key("from"),
        }),
    ],
    [
      `applyBudget ${plan.to}`,
      () =>
        applyBudget(meta, {
          campaignId: toId,
          dailyBudgetPaise: to + plan.dailyPaise,
          expectedPaise: to,
          idempotencyKey: run.key("to"),
        }),
    ],
  ]);
}

async function flow(run: Run, plan: Extract<Plan, { kind: "n8n_flow" }>): Promise<Outcome> {
  const target = run.targets.n8n;
  if (target === null) return refused("n8n flows are not configured for this client");
  const created = await createFromTemplate(target.cfg, {
    template: plan.template,
    segmentId: plan.segmentId,
    settings: target.settings,
    params: templateDefaults(plan.template),
    credentials: target.credentials,
    idempotencyKey: run.key("create"),
  });
  const first: Step = { write: `createFromTemplate ${plan.template}:${plan.segmentId}`, result: created };
  if (created.kind === "drifted" || created.kind === "refused") return abortedAfter([first], created);
  return applyInOrderStopOnDrift(
    [
      [
        `setActive ${created.ref}`,
        () => setActive(target.cfg, { workflowId: created.ref, active: true, idempotencyKey: run.key("activate") }),
      ],
    ],
    [first],
  );
}

async function messaging(deps: ActionDeps, run: Run, plan: Extract<Ready, { kind: "messaging" }>) {
  const ref = { clientId: run.action.clientId, actionId: run.action.id };
  const { input } = plan;
  switch (input.engine) {
    case "listmonk": {
      const listmonk = run.targets.listmonk;
      if (listmonk === null) return refused("Listmonk is not configured");
      return applyInOrderStopOnDrift([
        [
          `scheduleCampaign ${input.campaign_id}`,
          () =>
            scheduleCampaign(listmonk, {
              campaignId: input.campaign_id,
              sendAt: new Date(input.send_at),
              idempotencyKey: run.key("schedule"),
            }),
        ],
      ]);
    }
    case "chatwoot": {
      const chatwoot = run.targets.chatwoot;
      if (chatwoot === null) return refused("Chatwoot is not configured for this client");
      const consent = consentGate({
        db: deps.db,
        tables: cleanTablesFor(ref.clientId),
        contactKey: contactKeyer(deps.contactKeySecret, ref.clientId),
      });
      return applyInOrderStopOnDrift([
        [
          `scheduleWhatsappCampaign ${plan.segmentId}`,
          () =>
            scheduleWhatsappCampaign(
              chatwoot,
              {
                inboxId: input.inbox_id,
                labelId: input.label_id,
                title: run.action.title,
                template: input.template,
                bodyParams: input.body_params,
                scheduledAt: new Date(input.send_at),
                idempotencyKey: run.key("whatsapp"),
              },
              consent,
            ),
        ],
      ]);
    }
    default: {
      const unreachable: never = input;
      return unreachable;
    }
  }
}

type Ready =
  Exclude<Plan, { kind: "messaging" }> | (Extract<Plan, { kind: "messaging" }> & { readonly input: ExecutionInput });

const MARKETER: Ready = { kind: "manual", detect: { kind: "marketer" } };

function ready(plan: Plan, approval: Approval): Ready {
  if (plan.kind !== "messaging") return plan;
  switch (approval.kind) {
    case "none":
      return MARKETER;
    case "invalid":
      return { kind: "refused", note: approval.note };
    case "input":
      return approval.input.engine === plan.engine
        ? { ...plan, input: approval.input }
        : {
            kind: "refused",
            note: `the approval names ${approval.input.engine}, the proposal sends with ${plan.engine}`,
          };
    default: {
      const unreachable: never = approval;
      return unreachable;
    }
  }
}

async function automatic(deps: ActionDeps, run: Run, plan: Ready): Promise<Outcome | null> {
  const meta = run.targets.meta;
  switch (plan.kind) {
    case "meta_budget":
      return meta === null ? refused("Meta Ads is not connected for this client") : metaBudget(meta, run, plan);
    case "meta_pause":
      return meta === null
        ? refused("Meta Ads is not connected for this client")
        : applyInOrderStopOnDrift(
            plan.adIds.map((adId) => [
              `pauseAd ${adId}`,
              () => pauseAd(meta, { adId, idempotencyKey: run.key(`pause:${adId}`) }),
            ]),
          );
    case "meta_retire":
      return meta === null
        ? refused("Meta Ads is not connected for this client")
        : applyInOrderStopOnDrift([
            [
              `retireCreative ${plan.creativeId}`,
              () => retireCreative(meta, { creativeId: plan.creativeId, idempotencyKey: run.key("retire") }),
            ],
          ]);
    case "n8n_flow":
      return flow(run, plan);
    case "messaging":
      return messaging(deps, run, plan);
    case "refused":
      return refused(plan.note);
    case "manual":
      return null;
    default: {
      const unreachable: never = plan;
      return unreachable;
    }
  }
}

async function begin(deps: ActionDeps, input: { readonly action: StoredAction; readonly plan: Ready }) {
  const ref = { clientId: input.action.clientId, actionId: input.action.id };
  if (input.action.status === "executing") return startedBaseline(deps.db, ref);
  const baseline = await baselineFor(deps, { clientId: ref.clientId, plan: input.plan });
  const started = await transition(deps.db, ref, {
    from: ["approved"],
    to: "executing",
    event: { type: "note", payload: { kind: STARTED_NOTE, baseline } },
    at: deps.now(),
  });
  return started ? baseline : null;
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export const ERROR_NOTE = "execution_error";
const errorNoteSchema = z.object({ kind: z.literal(ERROR_NOTE) });

async function finish(
  deps: ActionDeps,
  input: { readonly ref: ActionRef; readonly plan: Ready; readonly outcome: Outcome },
) {
  const { ref, plan, outcome } = input;
  const done = outcome.kind === "executed";
  await transition(deps.db, ref, {
    from: ["executing"],
    to: done ? "measuring" : "failed",
    event: done
      ? { type: "executed", payload: { by: "executor", plan: plan.kind, steps: outcome.steps } }
      : {
          type: "execution_failed",
          payload: { outcome: outcome.outcome, note: outcome.note, plan: plan.kind, steps: outcome.steps },
        },
    at: deps.now(),
  });
  deps.logger.info(done ? "action executed" : "action aborted", {
    clientId: ref.clientId,
    actionId: ref.actionId,
    plan: plan.kind,
    steps: outcome.steps.length,
  });
  return done ? { executed: outcome.steps.length } : { aborted: outcome.outcome };
}

async function failedAttempt(
  deps: ActionDeps,
  input: { readonly ref: ActionRef; readonly plan: Ready; readonly error: unknown },
) {
  const notes = await latestEvents(deps.db, { ...input.ref, type: "note" });
  const attempts = notes.filter((note) => errorNoteSchema.safeParse(note.payload).success).length + 1;
  const note = describeError(input.error);
  if (attempts >= LIMITS.executionAttempts) {
    return finish(deps, { ...input, outcome: { kind: "aborted", outcome: "error", note, steps: [] } });
  }
  await addNote(deps.db, input.ref, { payload: { kind: ERROR_NOTE, attempt: attempts, error: note }, at: deps.now() });
  throw input.error;
}

export async function executeAction(deps: ActionDeps, ref: ActionRef): Promise<Counts> {
  const action = await loadAction(deps.db, ref);
  if (action === null) return { skipped: "action missing" };
  if (action.status !== "approved" && action.status !== "executing") return { skipped: `action is ${action.status}` };
  const plan = ready(planFor(action), await approvedInput(deps.db, ref));
  if (plan.kind === "manual" && action.status === "executing") return { skipped: "waiting for completion" };
  const baseline = await begin(deps, { action, plan });
  if (baseline === null) return { skipped: "another execution started first" };
  try {
    const timeZone = await clientTimeZone(deps.db, ref.clientId);
    const run: Run = {
      action,
      targets: deps.executionTargets({ clientId: ref.clientId, timeZone }),
      baseline,
      key: (step) => `action:${action.id}:${step}`,
    };
    const outcome = await automatic(deps, run, plan);
    if (outcome === null) return { awaiting: plan.kind === "manual" ? plan.detect.kind : plan.kind };
    return await finish(deps, { ref, plan, outcome });
  } catch (error) {
    return failedAttempt(deps, { ref, plan, error });
  }
}

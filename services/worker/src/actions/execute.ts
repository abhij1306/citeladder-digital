import { scheduleWhatsappCampaign } from "@citeladder/adapters/chatwoot";
import {
  addNegativeKeywords,
  pauseCampaign,
  setCampaignBudget,
  type AmazonAdsConfig,
} from "@citeladder/adapters/amazon-ads";
import type { WriteResult } from "@citeladder/adapters/kit";
import { scheduleCampaign } from "@citeladder/adapters/listmonk";
import { applyBudget, pauseAd, retireCreative, type MetaAdsConfig } from "@citeladder/adapters/meta-ads";
import { createFromTemplate, setActive, templateDefaults } from "@citeladder/adapters/n8n";
import { LIMITS, type ExecutionInput, type Logger } from "@citeladder/core";
import { adDraftById, cleanTablesFor, consentGate, contactKeyer, finishLaunch, type Database } from "@citeladder/db";
import { z } from "zod";
import { clientTimeZone } from "../clients.ts";
import type { Unavailable } from "../configured.ts";
import { changeBidsOnce } from "./bids.ts";
import { launchAds } from "./launch.ts";
import { amazonId, budgetRefs, metaId, planFor, type Plan } from "./plan.ts";
import {
  addNote,
  approvedInput,
  holdingAction,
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
  | { readonly kind: "waiting"; readonly note: string }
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

function partly(applied: readonly string[], note: string): string {
  const writes = [...new Set(applied)];
  return writes.length === 0 ? note : `partly applied (${writes.join(", ")}): ${note}`;
}

function appliedWrites(steps: readonly Step[]): string[] {
  return steps.flatMap((step) => (step.result.kind === "applied" ? [step.write] : []));
}

function abortedAfter(steps: readonly Step[], result: Extract<WriteResult, { kind: "drifted" | "refused" }>): Outcome {
  return { kind: "aborted", outcome: result.kind, note: partly(appliedWrites(steps), result.note), steps: [...steps] };
}

type Settled = Exclude<Outcome, { kind: "waiting" }>;
type Write = readonly [string, () => Promise<WriteResult>];

async function applyInOrderStopOnDrift(log: Step[], writes: readonly Write[]): Promise<Outcome> {
  for (const [write, run] of writes) {
    const result = await run();
    log.push({ write, result });
    if (result.kind === "drifted" || result.kind === "refused") return abortedAfter(log, result);
  }
  return { kind: "executed", steps: [...log] };
}

function refused(note: string): Outcome {
  return { kind: "aborted", outcome: "refused", note, steps: [] };
}

const META_TEXT = { label: "Meta Ads", missing: "Meta Ads is not connected for this client" };
const AMAZON_TEXT = { label: "Amazon Ads", missing: "Amazon Ads is not connected for this client" };

function unavailable(target: Unavailable, text: { readonly label: string; readonly missing: string }): Outcome {
  return refused(target.kind === "invalid" ? `${text.label} settings are invalid: ${target.reason}` : text.missing);
}

type Run = {
  readonly action: StoredAction;
  readonly targets: ExecutionTargets;
  readonly baseline: Baseline;
  readonly key: (step: string) => string;
  readonly log: Step[];
};

type BudgetWrite = {
  readonly campaignId: string;
  readonly dailyBudgetPaise: number;
  readonly expectedPaise: number;
  readonly idempotencyKey: string;
};

type Shift = {
  readonly plan: Extract<Plan, { kind: "meta_budget" | "amazon_budget" }>;
  readonly idOf: (ref: string) => string | null;
  readonly minDailyPaise: number;
  readonly write: (input: BudgetWrite) => Promise<WriteResult>;
};

function shiftBudget(run: Run, shift: Shift): Promise<Outcome> {
  const { plan } = shift;
  const from = run.baseline[plan.from] ?? null;
  const to = run.baseline[plan.to] ?? null;
  const fromId = shift.idOf(plan.from);
  const toId = shift.idOf(plan.to);
  if (from === null || to === null || fromId === null || toId === null) {
    return Promise.resolve(refused("the last sync has no campaign daily budget for both campaigns"));
  }
  if (from - plan.dailyPaise < shift.minDailyPaise) {
    return Promise.resolve(
      refused(
        `${plan.from} has ${from} paise a day; moving ${plan.dailyPaise} leaves less than ${shift.minDailyPaise}`,
      ),
    );
  }
  const step = (input: { ref: string; campaignId: string; next: number; expected: number; key: string }): Write => [
    `applyBudget ${input.ref}`,
    () =>
      shift.write({
        campaignId: input.campaignId,
        dailyBudgetPaise: input.next,
        expectedPaise: input.expected,
        idempotencyKey: run.key(input.key),
      }),
  ];
  return applyInOrderStopOnDrift(run.log, [
    step({ ref: plan.from, campaignId: fromId, next: from - plan.dailyPaise, expected: from, key: "from" }),
    step({ ref: plan.to, campaignId: toId, next: to + plan.dailyPaise, expected: to, key: "to" }),
  ]);
}

function amazonWrites(amazon: AmazonAdsConfig, run: Run, plan: AmazonPlan): Promise<Outcome> {
  switch (plan.kind) {
    case "amazon_budget":
      return shiftBudget(run, {
        plan,
        idOf: amazonId,
        minDailyPaise: LIMITS.amazonAdsMinBudgetPaise,
        write: (input) => setCampaignBudget(amazon, input),
      });
    case "amazon_pause":
      return applyInOrderStopOnDrift(
        run.log,
        plan.campaignIds.map((campaignId) => [
          `pauseCampaign ${campaignId}`,
          () => pauseCampaign(amazon, { campaignId, idempotencyKey: run.key(`pause:${campaignId}`) }),
        ]),
      );
    case "amazon_negatives":
      return applyInOrderStopOnDrift(run.log, [
        [
          `addNegativeKeywords ${plan.campaignId}`,
          () =>
            addNegativeKeywords(amazon, {
              campaignId: plan.campaignId,
              terms: plan.terms,
              idempotencyKey: run.key("negatives"),
            }),
        ],
      ]);
    default: {
      const unreachable: never = plan;
      return unreachable;
    }
  }
}

type AmazonPlan = Extract<Plan, { kind: "amazon_budget" | "amazon_pause" | "amazon_negatives" }>;

function unraisable(run: Run, plan: Extract<Plan, { kind: "meta_source" }>): Outcome | null {
  const to = run.baseline[plan.to] ?? null;
  return to === null
    ? refused(`the last sync has no daily budget for ${plan.to}, so its raise cannot be detected`)
    : null;
}

function metaSource(meta: MetaAdsConfig, run: Run, plan: Extract<Plan, { kind: "meta_source" }>): Promise<Outcome> {
  const from = run.baseline[plan.from] ?? null;
  const fromId = metaId(plan.from);
  if (from === null || fromId === null) {
    return Promise.resolve(refused(`the last sync has no daily budget for ${plan.from}`));
  }
  if (from - plan.dailyPaise <= 0) {
    return Promise.resolve(refused(`${plan.from} has ${from} paise a day, less than the ${plan.dailyPaise} to move`));
  }
  return applyInOrderStopOnDrift(run.log, [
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
  ]);
}

async function flow(run: Run, plan: Extract<Plan, { kind: "n8n_flow" }>): Promise<Outcome> {
  const { n8n } = run.targets;
  if (n8n.kind !== "ok")
    return unavailable(n8n, { label: "n8n", missing: "n8n flows are not configured for this client" });
  const target = n8n.value;
  const created = await createFromTemplate(target.cfg, {
    template: plan.template,
    segmentId: plan.segmentId,
    settings: target.settings,
    params: templateDefaults(plan.template),
    credentials: target.credentials,
    idempotencyKey: run.key("create"),
  });
  const first: Step = { write: `createFromTemplate ${plan.template}:${plan.segmentId}`, result: created };
  run.log.push(first);
  if (created.kind === "drifted" || created.kind === "refused") return abortedAfter(run.log, created);
  return applyInOrderStopOnDrift(run.log, [
    [
      `setActive ${created.ref}`,
      () => setActive(target.cfg, { workflowId: created.ref, active: true, idempotencyKey: run.key("activate") }),
    ],
  ]);
}

async function messaging(deps: ActionDeps, run: Run, plan: Extract<Ready, { kind: "messaging" }>) {
  const { clientId } = run.action;
  const { input } = plan;
  if (Date.parse(input.send_at) <= deps.now().getTime()) {
    return refused(`the approved send time ${input.send_at} has passed`);
  }
  const consent = consentGate({
    db: deps.db,
    tables: cleanTablesFor(clientId),
    contactKey: contactKeyer(deps.contactKeySecret, clientId),
  });
  switch (input.engine) {
    case "listmonk": {
      const { listmonk } = run.targets;
      if (listmonk.kind !== "ok")
        return unavailable(listmonk, { label: "Listmonk", missing: "Listmonk is not configured" });
      return applyInOrderStopOnDrift(run.log, [
        [
          `scheduleCampaign ${input.campaign_id}`,
          () =>
            scheduleCampaign(
              listmonk.value,
              { campaignId: input.campaign_id, sendAt: new Date(input.send_at), idempotencyKey: run.key("schedule") },
              consent,
            ),
        ],
      ]);
    }
    case "chatwoot": {
      const { chatwoot } = run.targets;
      if (chatwoot.kind !== "ok")
        return unavailable(chatwoot, { label: "Chatwoot", missing: "Chatwoot is not configured for this client" });
      return applyInOrderStopOnDrift(run.log, [
        [
          `scheduleWhatsappCampaign ${plan.segmentId}`,
          () =>
            scheduleWhatsappCampaign(
              chatwoot.value,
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

async function sourceLowering(run: Run, plan: Extract<Plan, { kind: "meta_source" }>): Promise<Outcome> {
  const { meta } = run.targets;
  switch (meta.kind) {
    case "ok":
      return metaSource(meta.value, run, plan);
    case "not_configured":
      return { kind: "executed", steps: [] };
    case "invalid":
      return unavailable(meta, META_TEXT);
    default: {
      const unreachable: never = meta;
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

const SEND_WINDOW_MS = LIMITS.messagingSendWindowMinutes * 60_000;

export function beforeSendWindow(plan: Ready, now: Date): boolean {
  if (plan.kind !== "messaging") return false;
  return Date.parse(plan.input.send_at) - now.getTime() > SEND_WINDOW_MS;
}

async function automatic(deps: ActionDeps, run: Run, plan: Ready): Promise<Outcome | null> {
  const { meta, amazonAds: amazon, adAssets } = run.targets;
  switch (plan.kind) {
    case "meta_budget":
      return meta.kind === "ok"
        ? shiftBudget(run, { plan, idOf: metaId, minDailyPaise: 1, write: (input) => applyBudget(meta.value, input) })
        : unavailable(meta, META_TEXT);
    case "amazon_budget":
    case "amazon_pause":
    case "amazon_negatives":
      return amazon.kind === "ok" ? amazonWrites(amazon.value, run, plan) : unavailable(amazon, AMAZON_TEXT);
    case "amazon_bids":
      return amazon.kind === "ok"
        ? applyInOrderStopOnDrift(run.log, [
            [
              `changeBids ${plan.campaignId}`,
              () =>
                changeBidsOnce(
                  { db: deps.db, ref: { clientId: run.action.clientId, actionId: run.action.id }, now: deps.now },
                  {
                    amazon: amazon.value,
                    campaignId: plan.campaignId,
                    changePct: plan.changePct,
                    idempotencyKey: run.key("bids"),
                  },
                ),
            ],
          ])
        : unavailable(amazon, AMAZON_TEXT);
    case "meta_source":
      return unraisable(run, plan) ?? sourceLowering(run, plan);
    case "meta_pause":
      return meta.kind === "ok"
        ? applyInOrderStopOnDrift(
            run.log,
            plan.adIds.map((adId) => [
              `pauseAd ${adId}`,
              () => pauseAd(meta.value, { adId, idempotencyKey: run.key(`pause:${adId}`) }),
            ]),
          )
        : unavailable(meta, META_TEXT);
    case "meta_retire":
      return meta.kind === "ok"
        ? applyInOrderStopOnDrift(run.log, [
            [
              `retireCreative ${plan.creativeId}`,
              () => retireCreative(meta.value, { creativeId: plan.creativeId, idempotencyKey: run.key("retire") }),
            ],
          ])
        : unavailable(meta, META_TEXT);
    case "meta_launch":
      if (meta.kind !== "ok") return unavailable(meta, META_TEXT);
      if (adAssets.kind !== "ok")
        return unavailable(adAssets, {
          label: "The ad asset store",
          missing: "no asset store is configured for ad visuals",
        });
      return launchAds(
        {
          db: deps.db,
          meta: meta.value,
          assets: adAssets.value,
          clientId: run.action.clientId,
          actionId: run.action.id,
          key: run.key("launch"),
          step: (step) => run.log.push(step),
        },
        plan,
      );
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

export const META_SOURCE_NOTE = "meta_source_lowered";
const metaSourceNoteSchema = z.object({ kind: z.literal(META_SOURCE_NOTE), by_hand: z.boolean() });

export async function metaSourceNote(db: Database, ref: ActionRef): Promise<{ readonly byHand: boolean } | null> {
  const notes = await latestEvents(db, { ...ref, type: "note" });
  const found = notes.map((note) => metaSourceNoteSchema.safeParse(note.payload)).find((parsed) => parsed.success);
  return found?.data === undefined ? null : { byHand: found.data.by_hand };
}

async function awaitRaise(
  deps: ActionDeps,
  input: {
    readonly ref: ActionRef;
    readonly plan: Extract<Plan, { kind: "meta_source" }>;
    readonly steps: readonly Step[];
  },
): Promise<Counts> {
  const { plan } = input;
  await addNote(deps.db, input.ref, {
    payload: {
      kind: META_SOURCE_NOTE,
      by_hand: input.steps.length === 0,
      raise: { ref: plan.to, daily_paise: plan.dailyPaise },
      lower: { ref: plan.from, daily_paise: plan.dailyPaise },
      steps: input.steps,
    },
    at: deps.now(),
  });
  return { awaiting: "budget_raised" };
}

export const ERROR_NOTE = "execution_error";
const errorNoteSchema = z.object({
  kind: z.literal(ERROR_NOTE),
  steps: z.array(z.object({ write: z.string(), result: z.object({ kind: z.string() }) })).default([]),
});

async function finish(
  deps: ActionDeps,
  input: { readonly ref: ActionRef; readonly plan: Ready; readonly outcome: Settled },
) {
  const { ref, plan, outcome } = input;
  const done = outcome.kind === "executed";
  if (!done && plan.kind === "meta_launch") {
    await finishLaunch(deps.db, { ...ref, draftId: plan.draftId, complete: false });
  }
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

export const LAUNCH_WAITING_NOTE = "launch_waiting";
const launchWaitSchema = z.object({ kind: z.literal(LAUNCH_WAITING_NOTE) });

async function placedSoFar(db: Database, input: { readonly ref: ActionRef; readonly plan: Ready }): Promise<string> {
  const { ref, plan } = input;
  if (plan.kind !== "meta_launch") return "";
  const draft = await adDraftById(db, { clientId: ref.clientId, draftId: plan.draftId });
  const placed = (draft?.items ?? []).filter((item) => item.platformAdId !== null);
  const ids = (status: "active" | "paused") =>
    placed.filter((item) => item.adStatus === status).map((item) => item.platformAdId);
  const listed = (found: readonly (string | null)[]) => (found.length === 0 ? "none" : found.join(", "));
  return `Last confirmed live: ${listed(ids("active"))}. Last confirmed paused: ${listed(ids("paused"))}. Meta may hold an ad whose answer was lost, so check Ads Manager.`;
}

async function waitForMeta(
  deps: ActionDeps,
  input: { readonly ref: ActionRef; readonly plan: Ready; readonly note: string },
): Promise<Counts> {
  const { ref, plan, note } = input;
  const notes = await latestEvents(deps.db, { ...ref, type: "note" });
  const waits = notes.filter((event) => launchWaitSchema.safeParse(event.payload).success).length;
  if (waits >= LIMITS.adLaunchWaits) {
    const stopped = `stopped after ${waits} attempts. ${note}. ${await placedSoFar(deps.db, { ref, plan })}`;
    return finish(deps, { ref, plan, outcome: { kind: "aborted", outcome: "refused", note: stopped, steps: [] } });
  }
  await addNote(deps.db, ref, { payload: { kind: LAUNCH_WAITING_NOTE, note }, at: deps.now() });
  return { awaiting: "meta" };
}

async function failedAttempt(
  deps: ActionDeps,
  input: { readonly ref: ActionRef; readonly plan: Ready; readonly error: unknown; readonly steps: readonly Step[] },
) {
  const notes = await latestEvents(deps.db, { ...input.ref, type: "note" });
  const earlier = notes.flatMap((note) => {
    const parsed = errorNoteSchema.safeParse(note.payload);
    return parsed.success ? [parsed.data] : [];
  });
  const attempts = earlier.length + 1;
  const message = describeError(input.error);
  if (attempts >= LIMITS.executionAttempts) {
    const applied = [
      ...earlier.flatMap((note) => note.steps.flatMap((step) => (step.result.kind === "applied" ? [step.write] : []))),
      ...appliedWrites(input.steps),
    ];
    const outcome: Settled = { kind: "aborted", outcome: "error", note: partly(applied, message), steps: input.steps };
    return finish(deps, { ref: input.ref, plan: input.plan, outcome });
  }
  await addNote(deps.db, input.ref, {
    payload: { kind: ERROR_NOTE, attempt: attempts, error: message, steps: input.steps },
    at: deps.now(),
  });
  throw input.error;
}

async function waiting(
  deps: ActionDeps,
  input: { readonly ref: ActionRef; readonly action: StoredAction; readonly plan: Ready },
): Promise<string | null> {
  const { ref, action, plan } = input;
  if (plan.kind === "manual" && action.status === "executing") return "waiting for completion";
  if (action.status === "approved" && beforeSendWindow(plan, deps.now())) return "waiting for send window";
  if (plan.kind === "meta_source" && (await metaSourceNote(deps.db, ref)) !== null) return "waiting for completion";
  return null;
}

export async function executeAction(deps: ActionDeps, ref: ActionRef): Promise<Counts> {
  const counts = await holdingAction(deps.db, ref, () => executeHeld(deps, ref));
  return counts === "held" ? { skipped: "another execution is running" } : counts;
}

async function executeHeld(deps: ActionDeps, ref: ActionRef): Promise<Counts> {
  const action = await loadAction(deps.db, ref);
  if (action === null) return { skipped: "action missing" };
  if (action.status !== "approved" && action.status !== "executing") return { skipped: `action is ${action.status}` };
  const plan = ready(planFor(action), await approvedInput(deps.db, ref));
  const reason = await waiting(deps, { ref, action, plan });
  if (reason !== null) return { skipped: reason };
  const baseline = await begin(deps, { action, plan });
  if (baseline === null) return { skipped: "another execution started first" };
  const log: Step[] = [];
  try {
    const timeZone = await clientTimeZone(deps.db, ref.clientId);
    const run: Run = {
      action,
      targets: await deps.executionTargets({ clientId: ref.clientId, timeZone }),
      baseline,
      key: (step) => `action:${action.id}:${step}`,
      log,
    };
    const outcome = await automatic(deps, run, plan);
    if (outcome === null) return { awaiting: plan.kind === "manual" ? plan.detect.kind : plan.kind };
    if (plan.kind === "meta_source" && outcome.kind === "executed") {
      return await awaitRaise(deps, { ref, plan, steps: outcome.steps });
    }
    if (outcome.kind === "waiting") return await waitForMeta(deps, { ref, plan, note: outcome.note });
    return await finish(deps, { ref, plan, outcome });
  } catch (error) {
    return failedAttempt(deps, { ref, plan, error, steps: log });
  }
}

import { addDays, LIMITS, localDate, type ActionStatus } from "@citeladder/core";
import { clientTimeZone } from "../clients.ts";
import { metaSourceNote, startedBaseline, type ActionDeps, type Baseline, type Counts } from "./execute.ts";
import { checkGuardrail, executedAt, measurementWindows } from "./measure.ts";
import { planFor, type Detect, type Plan } from "./plan.ts";
import { actionsIn, latestEvents, transition, type StoredAction } from "./store.ts";
import { campaignStates, measureValue } from "./warehouse.ts";

export type ActionJob = {
  readonly name: "execute_action" | "measure_action";
  readonly jobId: string;
  readonly payload: { readonly clientId: string; readonly actionId: string };
};

export type SweepDeps = ActionDeps & { readonly queue: (job: ActionJob) => Promise<void> };

const PAUSED = new Set(["PAUSED", "REMOVED", "ARCHIVED", "DELETED"]);
const ACTIVE = new Set(["ACTIVE", "ENABLED"]);

const HOUR_MS = 3_600_000;

function job(name: ActionJob["name"], input: { readonly action: StoredAction; readonly now: Date }): ActionJob {
  const hour = input.now.toISOString().slice(0, 13).replaceAll(/\D/g, "");
  const { action } = input;
  return { name, jobId: `${name}--${action.id}--${hour}`, payload: { clientId: action.clientId, actionId: action.id } };
}

type Scope = { readonly action: StoredAction; readonly timeZone: string; readonly baseline: Baseline };

async function completed(deps: ActionDeps, scope: Scope, detect: Detect): Promise<boolean> {
  const { clientId } = scope.action;
  switch (detect.kind) {
    case "budget": {
      const states = await campaignStates(deps.db, { clientId, refs: [detect.from, detect.to] });
      const before = (ref: string) => scope.baseline[ref] ?? null;
      const now = (ref: string) => states.get(ref)?.dailyBudgetPaise ?? null;
      const fromBefore = before(detect.from);
      const fromNow = now(detect.from);
      const toBefore = before(detect.to);
      const toNow = now(detect.to);
      const lowered = fromBefore !== null && fromNow !== null && fromNow < fromBefore;
      const raised = toBefore !== null && toNow !== null && toNow > toBefore;
      return lowered || raised;
    }
    case "budget_raised": {
      const states = await campaignStates(deps.db, { clientId, refs: [detect.ref] });
      const before = scope.baseline[detect.ref] ?? null;
      const now = states.get(detect.ref)?.dailyBudgetPaise ?? null;
      return before !== null && now !== null && now > before;
    }
    case "campaign_status": {
      const states = await campaignStates(deps.db, { clientId, refs: detect.targets });
      const wanted = detect.want === "paused" ? PAUSED : ACTIVE;
      return detect.targets.every((ref) => wanted.has(states.get(ref)?.status.toUpperCase() ?? ""));
    }
    case "feed_issues": {
      const today = localDate(deps.now(), scope.timeZone);
      const open = await measureValue(deps.db, {
        clientId,
        timeZone: scope.timeZone,
        queryId: "open_feed_issues",
        window: { from: addDays(today, -1), to: today },
        params: detect.params,
      });
      return open === 0;
    }
    case "marketer":
      return false;
    default: {
      const unreachable: never = detect;
      return unreachable;
    }
  }
}

async function stalled(deps: ActionDeps, action: StoredAction): Promise<boolean> {
  const [last] = await latestEvents(deps.db, { clientId: action.clientId, actionId: action.id, type: "note" });
  return last === undefined || deps.now().getTime() - last.at.getTime() >= HOUR_MS;
}

async function detectFor(deps: ActionDeps, input: { readonly action: StoredAction; readonly plan: Plan }) {
  const { plan } = input;
  if (plan.kind === "manual") return plan.detect;
  if (plan.kind !== "meta_source") return null;
  const note = await metaSourceNote(deps.db, { clientId: input.action.clientId, actionId: input.action.id });
  if (note === null) return null;
  const detect: Detect = note.byHand
    ? { kind: "budget", from: plan.from, to: plan.to }
    : { kind: "budget_raised", ref: plan.to };
  return detect;
}

async function watchExecuting(deps: SweepDeps, input: { readonly action: StoredAction; readonly timeZone: string }) {
  const detect = await detectFor(deps, { action: input.action, plan: planFor(input.action) });
  if (detect === null) {
    if (!(await stalled(deps, input.action))) return "running";
    await deps.queue(job("execute_action", { action: input.action, now: deps.now() }));
    return "requeued";
  }
  const ref = { clientId: input.action.clientId, actionId: input.action.id };
  const baseline = (await startedBaseline(deps.db, ref)) ?? {};
  if (!(await completed(deps, { ...input, baseline }, detect))) return "waiting";
  const moved = await transition(deps.db, ref, {
    from: ["executing"],
    to: "measuring",
    event: { type: "executed", payload: { by: "detected", detect: detect.kind } },
    at: deps.now(),
  });
  return moved ? "detected" : "waiting";
}

async function watchMeasuring(deps: SweepDeps, input: { readonly action: StoredAction; readonly timeZone: string }) {
  const { action, timeZone } = input;
  const at = await executedAt(deps, { clientId: action.clientId, actionId: action.id });
  if (at === null) return "no_event";
  const windows = measurementWindows({ executedAt: at, windowDays: action.measurement.window_days, timeZone });
  if (deps.now() >= windows.due) {
    await deps.queue(job("measure_action", { action, now: deps.now() }));
    return "due";
  }
  return checkGuardrail(deps, { action, executedAt: at, timeZone });
}

type Watch = (deps: SweepDeps, input: { readonly action: StoredAction; readonly timeZone: string }) => Promise<string>;

async function watchEach(
  deps: SweepDeps,
  input: { readonly actions: readonly StoredAction[]; readonly timeZone: string; readonly watch: Watch },
) {
  return Promise.all(
    input.actions.map((action) =>
      input.watch(deps, { action, timeZone: input.timeZone }).catch((error: unknown) => {
        deps.logger.error("action sweep step failed", {
          clientId: action.clientId,
          actionId: action.id,
          error: error instanceof Error ? error.message : String(error),
        });
        return "error";
      }),
    ),
  );
}

function tally(results: readonly string[], kind: string): number {
  return results.filter((result) => result === kind).length;
}

type Seen = { readonly results: readonly string[]; readonly unreadable: number };

async function inBatches(
  deps: SweepDeps,
  input: {
    readonly clientId: string;
    readonly status: ActionStatus;
    readonly visit: (batch: readonly StoredAction[]) => Promise<readonly string[]>;
  },
): Promise<Seen> {
  const page = async (after: string | null, seen: Seen): Promise<Seen> => {
    const batch = await actionsIn(deps.db, {
      clientId: input.clientId,
      status: input.status,
      after,
      limit: LIMITS.actionSweepRows,
    });
    const results = await input.visit(batch.actions);
    const total = { results: [...seen.results, ...results], unreadable: seen.unreadable + batch.unreadable };
    return batch.next === null ? total : page(batch.next, total);
  };
  return page(null, { results: [], unreadable: 0 });
}

export async function sweepActions(deps: SweepDeps, clientId: string): Promise<Counts> {
  const timeZone = await clientTimeZone(deps.db, clientId);
  const approved = await inBatches(deps, {
    clientId,
    status: "approved",
    visit: (actions) =>
      Promise.all(
        actions.map(async (action) => {
          await deps.queue(job("execute_action", { action, now: deps.now() }));
          return "queued";
        }),
      ),
  });
  const executed = await inBatches(deps, {
    clientId,
    status: "executing",
    visit: (actions) => watchEach(deps, { actions, timeZone, watch: watchExecuting }),
  });
  const measured = await inBatches(deps, {
    clientId,
    status: "measuring",
    visit: (actions) => watchEach(deps, { actions, timeZone, watch: watchMeasuring }),
  });
  const all = [...executed.results, ...measured.results];
  return {
    executionsQueued: approved.results.length + tally(executed.results, "requeued"),
    detected: tally(executed.results, "detected"),
    measurementsQueued: tally(measured.results, "due"),
    guardrailBreaches: tally(measured.results, "breached"),
    failedSteps: tally(all, "error"),
    unreadable: approved.unreadable + executed.unreadable + measured.unreadable,
  };
}

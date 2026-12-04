import { addDays, LIMITS, localDate } from "@citeladder/core";
import { clientTimeZone } from "../clients.ts";
import { startedBaseline, type ActionDeps, type Baseline, type Counts } from "./execute.ts";
import { checkGuardrail, executedAt, measurementWindows } from "./measure.ts";
import { planFor, type Detect } from "./plan.ts";
import { actionsIn, transition, type StoredAction } from "./store.ts";
import { campaignStates, measureValue } from "./warehouse.ts";

export type ActionJob = {
  readonly name: "execute_action" | "measure_action";
  readonly jobId: string;
  readonly payload: { readonly clientId: string; readonly actionId: string };
};

export type SweepDeps = ActionDeps & { readonly queue: (job: ActionJob) => Promise<void> };

const PAUSED = new Set(["PAUSED", "REMOVED", "ARCHIVED", "DELETED"]);
const ACTIVE = new Set(["ACTIVE", "ENABLED"]);

function job(name: ActionJob["name"], action: StoredAction): ActionJob {
  return { name, jobId: `${name}--${action.id}`, payload: { clientId: action.clientId, actionId: action.id } };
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

async function detectManual(deps: ActionDeps, input: { readonly action: StoredAction; readonly timeZone: string }) {
  const plan = planFor(input.action);
  if (plan.kind !== "manual") return false;
  const ref = { clientId: input.action.clientId, actionId: input.action.id };
  const baseline = (await startedBaseline(deps.db, ref)) ?? {};
  if (!(await completed(deps, { ...input, baseline }, plan.detect))) return false;
  return transition(deps.db, ref, {
    from: ["executing"],
    to: "measuring",
    event: { type: "executed", payload: { by: "detected", detect: plan.detect.kind } },
    at: deps.now(),
  });
}

async function watchMeasuring(deps: SweepDeps, input: { readonly action: StoredAction; readonly timeZone: string }) {
  const { action, timeZone } = input;
  const at = await executedAt(deps, { clientId: action.clientId, actionId: action.id });
  if (at === null) return "no_event";
  const windows = measurementWindows({ executedAt: at, windowDays: action.measurement.window_days, timeZone });
  if (deps.now() >= windows.due) {
    await deps.queue(job("measure_action", action));
    return "due";
  }
  return checkGuardrail(deps, { action, executedAt: at, timeZone });
}

export async function sweepActions(deps: SweepDeps, clientId: string): Promise<Counts> {
  const limit = LIMITS.actionSweepRows;
  const [approved, executing, measuring, timeZone] = await Promise.all([
    actionsIn(deps.db, { clientId, statuses: ["approved"], limit }),
    actionsIn(deps.db, { clientId, statuses: ["executing"], limit }),
    actionsIn(deps.db, { clientId, statuses: ["measuring"], limit }),
    clientTimeZone(deps.db, clientId),
  ]);
  await Promise.all(approved.map((action) => deps.queue(job("execute_action", action))));
  const detected = await Promise.all(executing.map((action) => detectManual(deps, { action, timeZone })));
  const watched = await Promise.all(measuring.map((action) => watchMeasuring(deps, { action, timeZone })));
  return {
    executionsQueued: approved.length,
    detected: detected.filter(Boolean).length,
    measurementsQueued: watched.filter((result) => result === "due").length,
    guardrailBreaches: watched.filter((result) => result === "breached").length,
  };
}

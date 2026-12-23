import {
  addDays,
  formatLocalDate,
  GOAL_METRIC_SPECS,
  monthDays,
  OPEN_ACTION_STATUSES,
  OPEN_PLAN_STATUSES,
  type ActionStatus,
  type GoalMetric,
  type PlanStatus,
} from "@citeladder/core";
import type { PlanItem } from "@citeladder/db";
import { PLAN_STATUS_LOOK } from "./plan-status";
import { measuredText, STATUS_LOOK, type Look } from "./actions";

export type PlanRowView = {
  readonly id: string;
  readonly title: string;
  readonly href: string | null;
  readonly why: string | null;
  readonly helps: string | null;
  readonly due: string;
  readonly overdue: boolean;
  readonly status: Look;
  readonly result: string | null;
  readonly edit: PlanDraft;
};

export type PlanDraft = {
  readonly kind: "action" | "work";
  readonly title: string;
  readonly why: string;
  readonly metric: GoalMetric | "";
  readonly dueOn: string;
  readonly status: PlanStatus;
  readonly outcome: string;
  readonly doneOn: string;
};

const openActions: ReadonlySet<ActionStatus> = new Set(OPEN_ACTION_STATUSES);
const openWork: ReadonlySet<PlanStatus> = new Set(OPEN_PLAN_STATUSES);

function progressOf(item: PlanItem): { readonly open: boolean; readonly status: Look; readonly result: string | null } {
  const { source } = item;
  switch (source.kind) {
    case "action":
      return {
        open: openActions.has(source.status),
        status: STATUS_LOOK[source.status],
        result: source.measured === null ? null : measuredText(source.measured),
      };
    case "work":
      return { open: openWork.has(source.status), status: PLAN_STATUS_LOOK[source.status], result: source.outcome };
    default: {
      const unreachable: never = source;
      return unreachable;
    }
  }
}

function draftOf(item: PlanItem, today: string): PlanDraft {
  const work = item.source.kind === "work" ? item.source : null;
  return {
    kind: item.source.kind,
    title: item.title,
    why: item.why ?? "",
    metric: item.metric ?? "",
    dueOn: item.dueOn,
    status: work?.status ?? "planned",
    outcome: work?.outcome ?? "",
    doneOn: work?.doneOn ?? today,
  };
}

export function planRows(
  items: readonly PlanItem[],
  scope: { readonly clientId: string; readonly today: string },
): PlanRowView[] {
  return items.map((item) => {
    const { open, status, result } = progressOf(item);
    return {
      id: item.id,
      title: item.title,
      href: item.source.kind === "action" ? `/c/${scope.clientId}/actions/${item.source.actionId}` : null,
      why: item.why,
      helps: item.metric === null ? null : GOAL_METRIC_SPECS[item.metric].label,
      due: formatLocalDate(item.dueOn),
      overdue: open && item.dueOn < scope.today,
      status,
      result,
      edit: draftOf(item, scope.today),
    };
  });
}

const DEFAULT_WORK_DAYS = 14;

export function newPlanDraft(month: string, today: string): PlanDraft {
  const { from, to } = monthDays(month);
  const soon = addDays(today, DEFAULT_WORK_DAYS);
  return {
    kind: "work",
    title: "",
    why: "",
    metric: "",
    dueOn: from > soon ? to : soon,
    status: "planned",
    outcome: "",
    doneOn: today,
  };
}

import { GOAL_METRICS_BY_MODEL, type BusinessModel, type GoalMetric } from "@citeladder/core";
import type { PlanOutcome } from "@citeladder/db";
import { NextResponse } from "next/server";
import { problem, type Problem } from "./api";

export function metricRefusal(metric: GoalMetric | null, model: BusinessModel): NextResponse<Problem> | null {
  return metric === null || GOAL_METRICS_BY_MODEL[model].includes(metric) ? null : problem("invalid", ["metric"]);
}

export function planResponse(outcome: PlanOutcome): NextResponse<Problem | { readonly outcome: "saved" }> {
  switch (outcome) {
    case "saved":
      return NextResponse.json({ outcome });
    case "exists":
      return problem("conflict");
    case "unknown":
      return problem("not_found");
    default: {
      const unreachable: never = outcome;
      return unreachable;
    }
  }
}

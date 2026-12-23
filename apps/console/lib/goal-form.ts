import { GOAL_METRIC_SPECS, goalMetricSchema, goalValueSchema, type GoalMetric } from "@citeladder/core";

export type GoalFormResult =
  | { readonly kind: "ready"; readonly targets: Readonly<Partial<Record<GoalMetric, number | null>>> }
  | { readonly kind: "invalid"; readonly metrics: readonly GoalMetric[] };

const GROUPING = /[₹,\s]/gu;
const AMOUNT = /^\d+(?:\.\d{1,2})?$/;
const PAISE_PER_RUPEE = 100;

function valueOf(metric: GoalMetric, typed: string): number | null | undefined {
  const plain = typed.replaceAll(GROUPING, "");
  if (plain === "") return null;
  if (!AMOUNT.test(plain)) return undefined;
  const scale = GOAL_METRIC_SPECS[metric].unit === "paise" ? PAISE_PER_RUPEE : 1;
  const parsed = goalValueSchema.safeParse(Math.round(Number(plain) * scale));
  return parsed.success ? parsed.data : undefined;
}

export function readGoalForm(typed: Readonly<Partial<Record<GoalMetric, string>>>): GoalFormResult {
  const read = Object.entries(typed).map(([key, text]) => {
    const metric = goalMetricSchema.parse(key);
    return { metric, value: valueOf(metric, text) };
  });
  const invalid = read.filter((goal) => goal.value === undefined).map((goal) => goal.metric);
  if (invalid.length > 0) return { kind: "invalid", metrics: invalid };
  return { kind: "ready", targets: Object.fromEntries(read.map((goal) => [goal.metric, goal.value])) };
}

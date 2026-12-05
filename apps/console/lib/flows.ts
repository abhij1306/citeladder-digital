import type { FlowRow, StepTotal } from "@citeladder/db";
import { CODE_PARAM, PERCENT_PARAM, waitParam, type ParamSpec } from "./flow-params";

export type StepKind = "Trigger" | "Wait" | "WhatsApp" | "Email" | "Branch" | "Ads" | "Exit" | "Step";
type Measure = { readonly from: "entered" | "completed" | "dropped"; readonly word: string };
type Params = Readonly<Record<string, unknown>>;
type Fact = { readonly label: string; readonly value: string | null };

type StepSpec = {
  readonly node: string;
  readonly kind: StepKind;
  readonly title: (params: Params) => string;
  readonly sub: (params: Params) => string;
  readonly measure: Measure | null;
  readonly edits: readonly ParamSpec[];
  readonly facts: readonly Fact[];
};

const DAY = 86_400;
const HOUR = 3_600;

function plural(value: number, unit: string): string {
  return `${value} ${unit}${value === 1 ? "" : "s"}`;
}

export function duration(seconds: unknown): string {
  if (typeof seconds !== "number" || seconds <= 0) return "Wait";
  if (seconds % DAY === 0 && seconds >= 2 * DAY) return plural(seconds / DAY, "day");
  if (seconds % HOUR === 0) return plural(seconds / HOUR, "hour");
  if (seconds < 60) return plural(Math.round(seconds), "second");
  return plural(Math.round(seconds / 60), "minute");
}

function shown(value: unknown): string {
  return typeof value === "string" || typeof value === "number" ? String(value) : "";
}

const text = (value: string) => () => value;
const SENT: Measure = { from: "completed", word: "sent" };
const WA_FACTS: readonly Fact[] = [
  { label: "Only if", value: "WhatsApp opted in" },
  { label: "Send window", value: null },
];
const EMAIL_FACTS: readonly Fact[] = [{ label: "Only if", value: "Email opted in" }];

function wait(node: string, input: { key: string; label: string; unit: "minutes" | "hours" | "days"; sub: string }) {
  return {
    node,
    kind: "Wait" as const,
    title: (params: Params) => duration(params[input.key]),
    sub: text(input.sub),
    measure: null,
    edits: [waitParam(input.key, input)],
    facts: [],
  };
}

function offerEmail(node: string, title: (params: Params) => string): StepSpec {
  return {
    node,
    kind: "Email",
    title,
    sub: (params) => `Code ${shown(params["offer_code"])}`,
    measure: SENT,
    edits: [CODE_PARAM, PERCENT_PARAM],
    facts: EMAIL_FACTS,
  };
}

function step(node: string, kind: StepKind, input: { title: string; sub?: string; measure?: Measure }): StepSpec {
  return {
    node,
    kind,
    title: text(input.title),
    sub: text(input.sub ?? ""),
    measure: input.measure ?? null,
    edits: [],
    facts: kind === "WhatsApp" ? WA_FACTS : [],
  };
}

const exitAfter = (node: string): StepSpec => ({
  node,
  kind: "Exit",
  title: (params) => `After ${duration(params["exit_after_seconds"])}`,
  sub: text(""),
  measure: null,
  edits: [waitParam("exit_after_seconds", { label: "Exit after", unit: "days" })],
  facts: [],
});

const percentOff = (prefix: string) => (params: Params) => `${prefix} ${shown(params["discount_percent"])}% off`;

export const FLOW_STEPS: Readonly<Record<string, readonly StepSpec[]>> = {
  abandoned_checkout: [
    step("Checkout started", "Trigger", {
      title: "Shopify: checkout started",
      sub: "No order before the reminder",
      measure: { from: "entered", word: "entered" },
    }),
    wait("Wait before reminder", {
      key: "remind_after_seconds",
      label: "Wait before reminder",
      unit: "hours",
      sub: "Skip if an order arrives",
    }),
    step("WhatsApp reminder", "WhatsApp", {
      title: "Cart reminder template",
      sub: "Opted-in contacts only",
      measure: SENT,
    }),
    step("Still abandoned after reminder?", "Branch", {
      title: "Ordered?",
      sub: "Yes: exit flow",
      measure: { from: "dropped", word: "yes" },
    }),
    wait("Wait before offer", { key: "offer_after_seconds", label: "Wait before offer", unit: "hours", sub: "" }),
    offerEmail("Email offer", percentOff("Still thinking?")),
    step("Add to retargeting audience", "Ads", {
      title: "Add to Meta retargeting audience",
      sub: "Email opted-in contacts only",
      measure: { from: "completed", word: "added" },
    }),
    exitAfter("Wait before exit"),
  ],
  welcome_series: [
    step("Customer signed up", "Trigger", {
      title: "Shopify: customer signed up",
      measure: { from: "entered", word: "entered" },
    }),
    wait("Wait before welcome", {
      key: "welcome_after_seconds",
      label: "Wait before welcome",
      unit: "minutes",
      sub: "",
    }),
    step("Welcome email", "Email", { title: "Welcome email", sub: "Opted-in contacts only", measure: SENT }),
    wait("Wait before offer", {
      key: "offer_after_seconds",
      label: "Wait before offer",
      unit: "hours",
      sub: "Skip if an order arrives",
    }),
    offerEmail("First order offer", percentOff("First order:")),
    step("Exit", "Exit", { title: "After the offer" }),
  ],
  repeat_purchase: [
    step("Order placed", "Trigger", { title: "Shopify: order placed", measure: { from: "entered", word: "entered" } }),
    wait("Wait before nudge", {
      key: "nudge_after_seconds",
      label: "Wait before nudge",
      unit: "days",
      sub: "Skip if they order again",
    }),
    step("WhatsApp nudge", "WhatsApp", {
      title: "Repeat purchase nudge",
      sub: "Opted-in contacts only",
      measure: SENT,
    }),
    offerEmail("Repeat purchase email", percentOff("Come back:")),
    step("Exit", "Exit", { title: "After the nudge" }),
  ],
  win_back: [
    step("Order placed", "Trigger", { title: "Shopify: order placed", measure: { from: "entered", word: "entered" } }),
    wait("Wait for lapse", {
      key: "lapse_after_seconds",
      label: "Lapse after",
      unit: "days",
      sub: "Skip if they order again",
    }),
    offerEmail("Win-back email", percentOff("We miss you:")),
    step("Add to win-back audience", "Ads", {
      title: "Add to Meta win-back audience",
      sub: "Email opted-in contacts only",
      measure: { from: "completed", word: "added" },
    }),
    exitAfter("Wait before exit"),
  ],
};

export type StepView = {
  readonly id: string;
  readonly kind: StepKind;
  readonly title: string;
  readonly sub: string;
  readonly count: { readonly value: number; readonly word: string } | null;
  readonly orders: number;
  readonly revenuePaise: number;
  readonly edits: readonly ParamSpec[];
  readonly facts: readonly Fact[];
};

function measured(total: StepTotal | undefined, measure: Measure): number {
  if (total === undefined) return 0;
  switch (measure.from) {
    case "entered":
      return total.entered;
    case "completed":
      return total.completed;
    case "dropped":
      return Math.max(total.entered - total.completed, 0);
    default: {
      const unreachable: never = measure.from;
      return unreachable;
    }
  }
}

export function flowSteps(flow: FlowRow, totals: readonly StepTotal[]): StepView[] {
  const own = new Map(totals.filter((total) => total.flowRef === flow.flowRef).map((total) => [total.stepRef, total]));
  const params = flow.params ?? {};
  const specs = flow.template === null ? undefined : FLOW_STEPS[flow.template];
  if (specs === undefined) {
    return [...own.values()].map((total) => ({
      id: total.stepRef,
      kind: "Step",
      title: total.stepRef,
      sub: "",
      count: { value: total.entered, word: "entered" },
      orders: total.orders,
      revenuePaise: total.revenuePaise,
      edits: [],
      facts: [],
    }));
  }
  return specs.map((spec) => ({
    id: spec.node,
    kind: spec.kind,
    title: spec.title(params),
    sub: spec.sub(params),
    count:
      spec.measure === null ? null : { value: measured(own.get(spec.node), spec.measure), word: spec.measure.word },
    orders: own.get(spec.node)?.orders ?? 0,
    revenuePaise: own.get(spec.node)?.revenuePaise ?? 0,
    edits: spec.edits,
    facts: spec.facts,
  }));
}

export function entered(steps: readonly StepView[]): number | null {
  const trigger = steps.find((view) => view.kind === "Trigger") ?? steps[0];
  return trigger?.count?.value ?? null;
}

export function flowResults(steps: readonly StepView[]): { readonly orders: number; readonly revenuePaise: number } {
  return steps.reduce(
    (total, view) => ({ orders: total.orders + view.orders, revenuePaise: total.revenuePaise + view.revenuePaise }),
    { orders: 0, revenuePaise: 0 },
  );
}

export function flowPath(clientId: string, flowRef: string): string {
  return `/c/${clientId}/flows/${encodeURIComponent(flowRef)}`;
}

export function flowRefFromSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

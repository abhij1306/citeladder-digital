import type { FlowRow, StepTotal } from "@citeladder/db";
import { flowChangeSchema } from "@citeladder/core";
import { describe, expect, it } from "vitest";
import { inputValue, paramSchema, waitParam, CODE_PARAM, PERCENT_PARAM } from "./flow-params";
import { duration, entered, flowPath, flowRefFromSegment, flowResults, flowSteps } from "./flows";

const FLOW: FlowRow = {
  flowRef: "abandoned_checkout:checkout_no_order_7d",
  workflowId: "wf-1",
  name: "Abandoned checkout",
  template: "abandoned_checkout",
  active: true,
  params: {
    remind_after_seconds: 3_600,
    offer_after_seconds: 86_400,
    exit_after_seconds: 604_800,
    offer_code: "CART5",
    discount_percent: 5,
  },
  syncedAt: new Date("2026-12-04T00:30:00Z"),
};

const total = (stepRef: string, entered: number, completed: number): StepTotal => ({
  flowRef: FLOW.flowRef,
  stepRef,
  entered,
  completed,
  orders: 0,
  revenuePaise: 0,
});

const TOTALS: StepTotal[] = [
  total("Checkout started", 412, 412),
  { ...total("WhatsApp reminder", 388, 388), orders: 12, revenuePaise: 1_440_000 },
  total("Still abandoned after reminder?", 388, 347),
  { ...total("Email offer", 301, 301), orders: 29, revenuePaise: 3_625_000 },
  total("Add to retargeting audience", 284, 284),
  {
    flowRef: "welcome_series:new_subscribers",
    stepRef: "Checkout started",
    entered: 9,
    completed: 9,
    orders: 4,
    revenuePaise: 90_000,
  },
];

describe("flow steps", () => {
  it("lays out the abandoned checkout steps with the mockup's counts and the stored params", () => {
    const steps = flowSteps(FLOW, TOTALS);
    expect(
      steps.map((step) => [
        step.kind,
        step.title,
        step.count === null ? null : `${step.count.value} ${step.count.word}`,
      ]),
    ).toEqual([
      ["Trigger", "Shopify: checkout started", "412 entered"],
      ["Wait", "1 hour", null],
      ["WhatsApp", "Cart reminder template", "388 sent"],
      ["Branch", "Ordered?", "41 yes"],
      ["Wait", "24 hours", null],
      ["Email", "Still thinking? 5% off", "301 sent"],
      ["Ads", "Add to Meta retargeting audience", "284 added"],
      ["Exit", "After 7 days", null],
    ]);
    expect(steps[5]?.sub).toBe("Code CART5");
    expect(entered(steps)).toBe(412);
    expect(steps[2]).toMatchObject({ orders: 12, revenuePaise: 1_440_000 });
    expect(flowResults(steps)).toEqual({ orders: 41, revenuePaise: 5_065_000 });
  });

  it("counts a step with no executions in the window as zero and keeps unknown templates readable", () => {
    expect(flowSteps(FLOW, []).find((step) => step.kind === "WhatsApp")?.count).toEqual({ value: 0, word: "sent" });
    const custom = flowSteps({ ...FLOW, template: null, params: null }, [total("Hook", 7, 7)]);
    expect(custom).toMatchObject([{ kind: "Step", title: "Hook", count: { value: 7, word: "entered" }, edits: [] }]);
    expect(entered(flowSteps({ ...FLOW, template: null }, []))).toBeNull();
  });

  it("names waits in the largest whole unit", () => {
    expect([12, 300, 3_600, 86_400, 259_200, 7_776_000, 0].map(duration)).toEqual([
      "12 seconds",
      "5 minutes",
      "1 hour",
      "24 hours",
      "3 days",
      "90 days",
      "Wait",
    ]);
  });

  it("links to the flow with its ref encoded", () => {
    expect(flowPath("demo", FLOW.flowRef)).toBe("/c/demo/flows/abandoned_checkout%3Acheckout_no_order_7d");
    expect(flowRefFromSegment("abandoned_checkout%3Acheckout_no_order_7d")).toBe(FLOW.flowRef);
    expect(flowRefFromSegment("promo%zz")).toBe("promo%zz");
  });
});

describe("flow params", () => {
  const remind = waitParam("remind_after_seconds", { label: "Wait before reminder", unit: "hours" });

  it("edits waits in their unit and stores seconds", () => {
    expect(remind.label).toBe("Wait before reminder (hours)");
    expect(inputValue(remind, 5_400)).toBe("1.5");
    expect(paramSchema(remind).parse("2")).toBe(7_200);
    expect(paramSchema(remind).safeParse("0").success).toBe(false);
    expect(paramSchema(remind).safeParse("9000").success).toBe(false);
  });

  it("upper-cases offer codes and keeps discounts whole and bounded", () => {
    expect(paramSchema(CODE_PARAM).parse(" cart10 ")).toBe("CART10");
    expect(paramSchema(CODE_PARAM).safeParse("CART 10").success).toBe(false);
    expect(paramSchema(PERCENT_PARAM).parse("10")).toBe(10);
    expect(paramSchema(PERCENT_PARAM).safeParse("95").success).toBe(false);
    expect(paramSchema(PERCENT_PARAM).safeParse("2.5").success).toBe(false);
  });

  it("accepts on/off and non-empty param changes with an idempotency key", () => {
    const key = "0b9a4f43-7a43-4c1e-9d5e-3e6c6f8a1b20";
    expect(flowChangeSchema.safeParse({ kind: "active", active: false, key }).success).toBe(true);
    expect(flowChangeSchema.safeParse({ kind: "params", expected: {}, params: {}, key }).success).toBe(false);
    expect(flowChangeSchema.safeParse({ kind: "params", expected: {}, params: { offer_code: "X" }, key }).success).toBe(
      false,
    );
    expect(
      flowChangeSchema.safeParse({ kind: "params", expected: { offer_code: "Y" }, params: { offer_code: "X" }, key })
        .success,
    ).toBe(true);
    expect(flowChangeSchema.safeParse({ kind: "params", expected: {}, params: { offer_code: "X" } }).success).toBe(
      false,
    );
  });
});

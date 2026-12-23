import type { PageTestEvidence } from "@citeladder/core";
import type { PageTestRecord } from "@citeladder/db";
import { describe, expect, it } from "vitest";
import { pageTestView } from "./page-tests";

const USER = "6b0d6c1e-9b1f-4c55-8f3e-2a8d4f1c7e90";

function record(test: Partial<PageTestRecord["test"]> = {}, evidence: Partial<PageTestEvidence> = {}): PageTestRecord {
  return {
    test: {
      id: "0b7f0c52-6d1e-4c0e-9a53-6f6f3a8f2a11",
      clientId: "demo",
      hypothesis: "A clearer headline gets more orders",
      change: "New headline",
      page: "/products/quilt",
      variantPage: null,
      goal: "purchase",
      design: "before_after",
      startsOn: "2026-11-15",
      endsOn: "2026-11-28",
      liftPercent: 20,
      resultSource: null,
      controlSessions: null,
      controlConversions: null,
      variantSessions: null,
      variantConversions: null,
      decision: null,
      decisionNote: null,
      decidedBy: null,
      decidedAt: null,
      cancelledAt: null,
      createdBy: USER,
      createdAt: new Date("2026-11-10T00:00:00Z"),
      ...test,
    },
    evidence: {
      today: "2026-12-05",
      dataThrough: "2026-12-04",
      goalSeen: true,
      control: { sample: { sessions: 20_000, conversions: 500 }, days: 14 },
      variant: { sample: { sessions: 20_000, conversions: 640 }, days: 14 },
      ...evidence,
    },
  };
}

describe("page test view", () => {
  it("shows both periods, the likely range and why a before and after test can mislead", () => {
    const view = pageTestView(record());
    expect(view.state).toBe("better");
    expect(view.details[0]).toContain("from 2.50% to 3.20%");
    expect(view.sides.map((side) => side.rate)).toEqual([
      { kind: "shown", text: "2.50%" },
      { kind: "shown", text: "3.20%" },
    ]);
    expect(view.cautions[0]).toContain("Before and after are different weeks");
    expect(view.can).toEqual({ cancel: false, decide: true, enterResults: false });
  });

  it("shows counts but no result or decision while the test runs", () => {
    const view = pageTestView(record({}, { today: "2026-11-20" }));
    expect(view.state).toBe("running");
    expect(view.sides[0]?.sessions).toEqual({ kind: "shown", text: "20,000" });
    expect(view.details.join(" ")).not.toContain("The rate went");
    expect(view.can).toEqual({ cancel: true, decide: false, enterResults: false });
  });

  it("asks for the numbers of a finished test from another tool until a decision is saved", () => {
    const entered = { design: "entered", resultSource: "Split tool" } as const;
    const none = { control: null, variant: null };
    expect(pageTestView(record(entered, none))).toMatchObject({
      state: "waiting",
      design: "Split test in Split tool",
      can: { enterResults: true, decide: false },
    });
    expect(pageTestView(record({ ...entered, decision: "keep" })).can.enterResults).toBe(false);
  });

  it("says a small test cannot rule out the change it was looking for", () => {
    const small = {
      control: { sample: { sessions: 1_777, conversions: 57 }, days: 14 },
      variant: { sample: { sessions: 1_955, conversions: 66 }, days: 14 },
    };
    const view = pageTestView(record({}, small));
    expect(view.state).toBe("no_difference");
    expect(view.finding).toContain("too small to rule out the 20% change");
    expect(view.decided).toEqual({ kind: "shown", text: "Not decided" });
  });

  it("never shows an unmeasured goal as zero conversions", () => {
    const view = pageTestView(record({ goal: "generate_lead" }, { goalSeen: false }));
    expect(view.state).toBe("not_measured");
    expect(view.sides[1]?.conversions).toEqual({ kind: "absent", reason: "not_measured" });
  });
});

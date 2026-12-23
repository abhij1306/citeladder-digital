import { describe, expect, it } from "vitest";
import {
  controlSpan,
  newPageTestSchema,
  pagePathSchema,
  pageTestUpdateSchema,
  readPageTest,
  type PageTestEvidence,
  type PageTestPlan,
} from "./page-tests.ts";

const plan: PageTestPlan = {
  design: "before_after",
  startsOn: "2026-11-15",
  endsOn: "2026-11-28",
  liftPercent: 20,
  cancelled: false,
};

function side(sessions: number, conversions: number, days = 14) {
  return { sample: { sessions, conversions }, days };
}

function evidence(change: Partial<PageTestEvidence>): PageTestEvidence {
  return {
    today: "2026-12-05",
    dataThrough: "2026-12-04",
    goalSeen: true,
    control: side(20_000, 500),
    variant: side(20_000, 640),
    ...change,
  };
}

const form = {
  hypothesis: "A clearer headline gets more orders",
  change: "New headline",
  page: "https://shop.example/products/quilt/?utm_source=meta",
  goal: "purchase",
  startsOn: "2026-11-15",
  endsOn: "2026-11-28",
  liftPercent: "20",
  design: "before_after",
};

describe("page test plan", () => {
  it("compares a before and after test with the same number of days just before it", () => {
    expect(controlSpan(plan)).toEqual({ from: "2026-11-01", to: "2026-11-14" });
    expect(controlSpan({ ...plan, design: "two_pages" })).toEqual({ from: "2026-11-15", to: "2026-11-28" });
  });

  it("stores a pasted address as the path GA4 reports", () => {
    expect(newPageTestSchema.parse(form)).toMatchObject({ page: "/products/quilt", liftPercent: 20 });
    expect(pagePathSchema.safeParse("products/quilt").success).toBe(false);
    expect(pagePathSchema.safeParse("(other)").success).toBe(false);
  });

  it.each([
    [{ endsOn: "2026-11-20" }, "endsOn"],
    [{ endsOn: "2027-06-01" }, "endsOn"],
    [{ design: "two_pages", variantPage: "/products/quilt/" }, "variantPage"],
    [{ design: "entered" }, "resultSource"],
  ])("refuses a plan that cannot be read later: %o", (change, field) => {
    const parsed = newPageTestSchema.safeParse({ ...form, ...change });
    expect(parsed.error?.issues.map((issue) => issue.path[0])).toContain(field);
  });

  it("refuses more conversions than visits", () => {
    const control = { sessions: 100, conversions: 101 };
    const variant = { sessions: 100, conversions: 5 };
    expect(pageTestUpdateSchema.safeParse({ kind: "results", control, variant }).success).toBe(false);
  });
});

describe("page test result", () => {
  it.each([
    [{ today: "2026-11-10" }, "planned"],
    [{ today: "2026-11-28" }, "running"],
    [{ today: "2026-11-29", dataThrough: "2026-11-27" }, "waiting"],
    [{ goalSeen: false }, "not_measured"],
    [{ control: side(0, 0, 0) }, "not_measured"],
    [{ control: side(90, 2), variant: side(80, 3) }, "too_small"],
    [{ variant: side(20_000, 510) }, "no_difference"],
    [{}, "better"],
    [{ variant: side(20_000, 380) }, "worse"],
  ] as const)("reads %o as %s", (change, state) => {
    expect(readPageTest(plan, evidence(change)).state).toBe(state);
  });

  it("gives no comparison while the test runs, so nobody stops it early on a lucky day", () => {
    const reading = readPageTest(plan, evidence({ today: "2026-11-25" }));
    expect(reading.comparison).toBeNull();
    expect(reading.neededPerSide).toBeGreaterThan(10_000);
  });

  it("says when other changes, missing days or too few visits weaken the result", () => {
    const reading = readPageTest(
      { ...plan, endsOn: "2026-11-30" },
      evidence({ control: side(4_000, 100, 12), variant: side(4_100, 160, 16) }),
    );
    expect(reading.state).toBe("better");
    expect(reading.cautions).toEqual(["other_changes", "partial_weeks", "missing_days", "under_planned"]);
  });

  it("warns when a typed-in split test did not split its visits evenly", () => {
    const entered = { ...plan, design: "entered" as const };
    const uneven = evidence({ control: side(20_000, 500, 0), variant: side(18_000, 500, 0) });
    expect(readPageTest(entered, uneven).cautions).toContain("uneven_split");
    expect(readPageTest(entered, evidence({ control: null, variant: null })).state).toBe("waiting");
  });

  it("keeps a cancelled test out of the results", () => {
    expect(readPageTest({ ...plan, cancelled: true }, evidence({})).state).toBe("cancelled");
  });
});

describe("typed-in results", () => {
  const results = (conversions: unknown) =>
    pageTestUpdateSchema.safeParse({
      kind: "results",
      control: { sessions: "1,200", conversions },
      variant: { sessions: 1_180, conversions: "0" },
    });

  it("reads numbers as people type them", () => {
    expect(results(" 30 ").data).toEqual({
      kind: "results",
      control: { sessions: 1_200, conversions: 30 },
      variant: { sessions: 1_180, conversions: 0 },
    });
  });

  it.each(["", " ", null, undefined, "3.5", "-1", "abc", "1,201"])("refuses %o and never reads it as zero", (typed) => {
    expect(results(typed).error?.issues.map((issue) => issue.path.join("."))).toEqual(["control.conversions"]);
  });
});

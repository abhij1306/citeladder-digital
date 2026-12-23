import { describe, expect, it } from "vitest";
import { compareRates, sessionsNeededPerSide, twoSidedPValue } from "./conversion-stats.ts";

describe("conversion statistics", () => {
  it("matches the normal distribution at the usual cut-offs", () => {
    expect(twoSidedPValue(1.959964)).toBeCloseTo(0.05, 5);
    expect(twoSidedPValue(-2.575829)).toBeCloseTo(0.01, 5);
    expect(twoSidedPValue(0)).toBeCloseTo(1, 5);
  });

  it("compares two rates with a two-proportion z test and a Newcombe interval", () => {
    const result = compareRates({ sessions: 10_000, conversions: 200 }, { sessions: 10_000, conversions: 250 });
    expect(result?.pValue).toBeCloseTo(0.0171, 3);
    expect(result?.difference).toBeCloseTo(0.005, 6);
    expect(result?.low).toBeGreaterThan(0);
    expect(result?.high).toBeCloseTo(0.0091, 3);
  });

  it("refuses to compare samples too small for the test, empty or impossible", () => {
    expect(compareRates({ sessions: 40, conversions: 1 }, { sessions: 40, conversions: 3 })).toBeNull();
    expect(compareRates({ sessions: 0, conversions: 0 }, { sessions: 5_000, conversions: 100 })).toBeNull();
    expect(compareRates({ sessions: 5_000, conversions: 6_000 }, { sessions: 5_000, conversions: 100 })).toBeNull();
  });

  it("plans the sessions each side needs for 80% power", () => {
    expect(sessionsNeededPerSide({ baseRate: 0.02, relativeLift: 0.2 })).toBe(21_106);
    expect(sessionsNeededPerSide({ baseRate: 0, relativeLift: 0.2 })).toBeNull();
    expect(sessionsNeededPerSide({ baseRate: 0.6, relativeLift: 1 })).toBeNull();
  });
});

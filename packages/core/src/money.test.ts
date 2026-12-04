import { describe, expect, it } from "vitest";
import { formatInr, formatInrCompact, paiseToRupees, rupeesToPaise } from "./money.ts";

describe("paise conversion", () => {
  it("stores rupees as whole paise", () => {
    expect(rupeesToPaise(15_000)).toBe(1_500_000);
    expect(rupeesToPaise(12_999.5)).toBe(1_299_950);
    expect(rupeesToPaise(0.105)).toBe(11);
  });

  it("refuses amounts beyond safe integers", () => {
    expect(() => rupeesToPaise(Number.MAX_SAFE_INTEGER)).toThrow();
  });

  it("converts paise back to rupees", () => {
    expect(paiseToRupees(3_800_000)).toBe(38_000);
  });
});

describe("formatInr", () => {
  it.each([
    [3_800_000, "₹38,000"],
    [48_000_000, "₹4,80,000"],
    [1_299_900, "₹12,999"],
    [1_234_567_800, "₹1,23,45,678"],
    [0, "₹0"],
    [40, "₹0"],
    [-1_500_000, "-₹15,000"],
  ])("formats %i paise as %s", (paise, expected) => {
    expect(formatInr(paise)).toBe(expected);
  });
});

describe("formatInrCompact", () => {
  it.each([
    [48_000_000, "₹4.8L"],
    [19_000_000, "₹1.9L"],
    [7_100_000, "₹71K"],
    [900_000, "₹9K"],
    [960_000, "₹9.6K"],
    [9_960_000, "₹1L"],
    [125_000_000, "₹12.5L"],
    [1_500_000_000, "₹1.5Cr"],
    [99_900, "₹999"],
    [99_960, "₹1K"],
    [0, "₹0"],
    [-48_000_000, "-₹4.8L"],
  ])("formats %i paise as %s", (paise, expected) => {
    expect(formatInrCompact(paise)).toBe(expected);
  });
});

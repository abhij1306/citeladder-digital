import { describe, expect, it } from "vitest";
import { formatCompact, formatInr, formatInrCell, formatInrCompact, paiseToRupees, rupeesToPaise } from "./money.ts";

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
    [-1_500_000, "−₹15,000"],
  ])("formats %i paise as %s", (paise, expected) => {
    expect(formatInr(paise)).toBe(expected);
  });
});

describe("formatInrCell", () => {
  it.each([
    [210_000, "₹2,100"],
    [3_800_000, "₹38,000"],
    [9_999_900, "₹99,999"],
    [9_999_950, "₹1.0L"],
    [10_000_000, "₹1.0L"],
    [11_000_000, "₹1.1L"],
    [11_400_000, "₹1.14L"],
    [-400_000, "−₹4,000"],
  ])("shows %i paise as %s: whole rupees below a lakh, lakh above", (paise, text) => {
    expect(formatInrCell(paise)).toBe(text);
  });
});

describe("formatInrCompact", () => {
  it.each([
    [48_000_000, "₹4.8L"],
    [47_800_000, "₹4.8L"],
    [20_000_000, "₹2.0L"],
    [19_000_000, "₹1.9L"],
    [12_640_000, "₹1.26L"],
    [11_400_000, "₹1.14L"],
    [10_000_000, "₹1.0L"],
    [9_600_000, "₹96K"],
    [9_960_000, "₹1.0L"],
    [7_100_000, "₹71K"],
    [900_000, "₹9K"],
    [960_000, "₹9.6K"],
    [996_000, "₹10K"],
    [125_000_000, "₹12.5L"],
    [99_600_000, "₹10L"],
    [999_600_000, "₹1.0Cr"],
    [1_500_000_000, "₹1.5Cr"],
    [2_340_000_000, "₹2.3Cr"],
    [99_900, "₹999"],
    [99_960, "₹1K"],
    [0, "₹0"],
    [40, "₹0"],
    [-48_000_000, "−₹4.8L"],
  ])("formats %i paise as %s", (paise, expected) => {
    expect(formatInrCompact(paise)).toBe(expected);
  });
});

describe("formatCompact", () => {
  it.each([
    [410_000, "4.1L"],
    [62_000, "62K"],
    [840, "840"],
    [-1_260, "−1.3K"],
    [0, "0"],
  ])("formats %i as %s", (value, expected) => {
    expect(formatCompact(value)).toBe(expected);
  });
});

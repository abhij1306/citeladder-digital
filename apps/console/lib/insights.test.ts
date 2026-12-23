import { LIMITS } from "@citeladder/core";
import { describe, expect, it } from "vitest";
import { adDataNote, comparedPeriod, insightWindow, periodOptions, periodQuerySchema } from "./insights";

const scope = { today: "2026-12-16", timeZone: "Asia/Kolkata" };

describe("insightWindow", () => {
  it("opens on the last full month", () => {
    expect(insightWindow(undefined, scope)).toMatchObject({
      param: "2026-11",
      name: "November",
      during: "in November",
      period: { from: "2026-11-01", to: "2026-11-30" },
      previous: { from: "2026-10-01", to: "2026-10-31" },
      latest: true,
    });
  });

  it("shows an older month and marks it as not the latest", () => {
    expect(insightWindow("2026-01", scope)).toMatchObject({
      param: "2026-01",
      previous: { from: "2025-12-01", to: "2025-12-31" },
      latest: false,
    });
  });

  it.each(["2026-12", "2027-03", "last week", "2026-13"])("falls back to the last full month for %s", (requested) => {
    expect(insightWindow(requested, scope).param).toBe("2026-11");
  });

  it.each([
    ["yesterday", { from: "2026-12-15", to: "2026-12-15" }, { from: "2026-12-14", to: "2026-12-14" }],
    ["7d", { from: "2026-12-09", to: "2026-12-15" }, { from: "2026-12-02", to: "2026-12-08" }],
    ["30d", { from: "2026-11-16", to: "2026-12-15" }, { from: "2026-10-17", to: "2026-11-15" }],
    ["this_month", { from: "2026-12-01", to: "2026-12-15" }, { from: "2026-11-01", to: "2026-11-15" }],
  ])("ends %s at yesterday and compares equal days", (preset, period, previous) => {
    expect(insightWindow(preset, scope)).toMatchObject({ param: preset, period, previous, latest: true });
  });

  it("caps the comparison at the end of a shorter previous month", () => {
    expect(insightWindow("this_month", { ...scope, today: "2026-03-31" }).previous).toMatchObject({
      from: "2026-02-01",
      to: "2026-02-28",
    });
  });

  it("has no this-month period on the first of a month", () => {
    const first = { ...scope, today: "2026-12-01" };
    expect(insightWindow("this_month", first).param).toBe("2026-11");
    expect(periodOptions(first.today).presets.map((option) => option.param)).toEqual(["yesterday", "7d", "30d"]);
  });
});

describe("periodOptions", () => {
  it("lists the presets and the last twelve full months, newest first", () => {
    const options = periodOptions("2026-02-10");
    expect(options.presets.map((option) => option.param)).toEqual(["yesterday", "7d", "30d", "this_month"]);
    expect(options.months).toHaveLength(LIMITS.periodMonthOptions);
    expect(options.months.slice(0, 2)).toEqual([
      { param: "2026-01", label: "Jan 2026" },
      { param: "2025-12", label: "Dec 2025" },
    ]);
  });
});

describe("adDataNote", () => {
  const window = insightWindow("7d", scope);

  it("says how far ad data reaches when it ends before the period", () => {
    expect(adDataNote("2026-12-12", window)).toMatch(/^ · Ad data up to .*12/);
  });

  it("puts the ad data date before the comparison, where a narrow header still shows it", () => {
    expect(comparedPeriod(window, "2026-12-12")).toMatch(/2026 · Ad data up to .*12.* · vs /);
    expect(comparedPeriod(window, null)).toBe(window.comparison);
  });

  it("stays quiet when ad data covers the period or there is none", () => {
    expect(adDataNote("2026-12-15", window)).toBe("");
    expect(adDataNote(null, window)).toBe("");
  });
});

describe("periodQuerySchema", () => {
  it("takes presets and months only", () => {
    expect(periodQuerySchema.safeParse({ period: "7d" }).success).toBe(true);
    expect(periodQuerySchema.safeParse({ period: "2026-11" }).success).toBe(true);
    expect(periodQuerySchema.safeParse({}).success).toBe(true);
    expect(periodQuerySchema.safeParse({ period: "14d" }).success).toBe(false);
  });
});

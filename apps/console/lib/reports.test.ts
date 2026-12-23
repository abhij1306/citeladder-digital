import type { ReportSnapshot } from "@citeladder/core";
import { describe, expect, it } from "vitest";
import { draftSummary, reportFileName, reportMonths, reportView } from "./reports";

const FULL = { elapsedDays: 30, totalDays: 30, startsLate: false, from: "2026-11-01", through: "2026-11-30" };
const WORK = { id: "4b8f0a3e-6c0c-4f57-9d0a-0d5a3c1f7a11", title: "Blanket sale", on: "2026-11-22", result: "Sent." };

const november: ReportSnapshot = {
  version: 1,
  takenOn: "2026-12-02",
  through: "2026-11-30",
  wholeMonth: true,
  counted: "orders",
  channelsThrough: "2026-11-30",
  results: [
    { metric: "store_revenue", actual: 96_000_000, previous: 81_300_000, target: 100_000_000, coverage: FULL },
    { metric: "attributed_revenue", actual: 47_800_000, previous: 40_500_000, target: 45_000_000, coverage: FULL },
    { metric: "cost_per_order", actual: 59_065, previous: 58_800, target: null, coverage: FULL },
  ],
  channels: [
    { channel: "email", spendPaise: null, results: 22, revenuePaise: 4_800_000 },
    { channel: "meta_ads", spendPaise: 7_800_000, results: 96, revenuePaise: 21_000_000 },
  ],
  uncredited: { results: 188, revenuePaise: 48_200_000 },
  gaps: [],
  done: [WORK],
  next: [],
};

describe("reportView", () => {
  const view = reportView("2026-11", { snapshot: november, hidden: [] });

  it("compares with the month before and judges each result against its goal", () => {
    expect(view.figures).toMatchObject([
      { label: "Store sales", value: "₹9.6L", change: "up 18%", target: "₹10L", verdict: { word: "Missed" } },
      { label: "Marketing sales", value: "₹4.8L", change: "up 18%", target: "₹4.5L", verdict: { word: "Met" } },
      { label: "Cost per order", value: "₹591", change: "about the same", target: null, verdict: null },
    ]);
  });

  it("orders channels by results and says what has no cost and what no channel is credited with", () => {
    expect(view.channels).toMatchObject([
      { label: "Meta ads", spend: { text: "₹78,000" }, results: "96", cost: { text: "₹813" }, share: 1 },
      { label: "Email", spend: { reason: "not_measured" }, results: "22", cost: { reason: "not_measured" } },
    ]);
    expect(view.notes).toEqual([
      "188 more orders, worth ₹4.8L, came without a campaign link or coupon, so no channel is credited with them.",
    ]);
  });

  it("says when the channels cover fewer days than the rest", () => {
    const shorter = reportView("2026-11", { snapshot: { ...november, channelsThrough: "2026-11-10" }, hidden: [] });
    expect(shorter.notes.at(-1)).toBe(
      "This part covers days up to 10 Nov 2026, the last day with all the data it needs.",
    );
  });

  it("leaves out work the marketer hid", () => {
    expect(view.done).toEqual([WORK]);
    expect(reportView("2026-11", { snapshot: november, hidden: [WORK.id] }).done).toEqual([]);
  });

  it("names the days covered and every gap when the month is not whole", () => {
    const partial = reportView("2026-11", {
      hidden: [],
      snapshot: {
        ...november,
        wholeMonth: false,
        through: "2026-11-17",
        results: [{ metric: "spend", actual: null, previous: null, target: 10_000_000, coverage: FULL }],
        gaps: [
          { source: "orders", newest: "2026-11-09" },
          { source: "spend", newest: null },
        ],
      },
    });
    expect(partial.covers).toBe("November 2026, up to 17 Nov 2026");
    expect(partial.figures).toMatchObject([{ value: null, change: null, verdict: null }]);
    expect(partial.missing).toEqual([
      "Shop orders arrived only up to 9 Nov 2026, so later days are missing.",
      "Ad and message spend is not connected yet, so figures that need it are left out.",
      "Spend could not be measured for this month.",
    ]);
  });
});

describe("draftSummary", () => {
  it("states the results in plain sentences", () => {
    expect(draftSummary("2026-11", november)).toBe(
      "In November 2026, store sales came to ₹9.6L, up 18% on October 2026. Marketing sales came to ₹4.8L, up 18%. Cost per order came to ₹591, about the same. Meta ads brought the most orders (96). 1 of 2 goals were met.",
    );
  });

  it("names no best channel on a tie", () => {
    const channels = november.channels.map((row) => ({ ...row, results: 5 }));
    expect(draftSummary("2026-11", { ...november, channels })).not.toContain("brought the most");
  });

  it("leaves out goals it is too early to judge", () => {
    const early = { ...FULL, elapsedDays: 1, through: "2026-11-01" };
    const results = november.results.map((row) => ({ ...row, coverage: early }));
    const text = draftSummary("2026-11", { ...november, wholeMonth: false, through: "2026-11-01", results });
    expect(text).toContain("store sales came to");
    expect(text).not.toContain("goal");
  });

  it("calls a goal met only when its own month of data is whole", () => {
    const running = { ...FULL, elapsedDays: 20, through: "2026-11-20" };
    const said = (coverages: readonly (typeof FULL)[]) =>
      draftSummary("2026-11", {
        ...november,
        wholeMonth: false,
        results: november.results.map((row, index) => ({ ...row, coverage: coverages[index] ?? FULL })),
      });
    expect(said([running, running])).toMatch(/goals were on track\.$/);
    expect(said([running, FULL])).toMatch(/goals were met or on track\.$/);
  });

  it("says so when nothing was measured", () => {
    const results = november.results.map((row) => ({ ...row, actual: null }));
    expect(draftSummary("2026-11", { ...november, results })).toBe("No results could be measured for November 2026.");
  });
});

it("offers this month and the six before it", () => {
  expect(reportMonths("2027-01-05")).toEqual([
    "2027-01",
    "2026-12",
    "2026-11",
    "2026-10",
    "2026-09",
    "2026-08",
    "2026-07",
  ]);
});

it("names the file after the client, also when the name has no Latin letters", () => {
  expect(reportFileName({ clientName: 'Šárka & Co. "Home"', month: "2026-11" })).toBe(
    "sarka-co-home-report-2026-11.pdf",
  );
  expect(reportFileName({ clientName: "हिन्दी", month: "2026-11" })).toBe("report-2026-11.pdf");
});

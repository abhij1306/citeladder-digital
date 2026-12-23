import { LIMITS, type PastAd, type PreScore, type ScoredFormat } from "@citeladder/core";
import { describe, expect, it } from "vitest";
import { scoreView, worksView } from "./creative-scores";

function ads(format: ScoredFormat, count: number, results: number): PastAd[] {
  const traits = { format, angles: null, offer: null };
  return Array.from({ length: count }, () => ({ campaign: "1", spendPaise: 1_000_000, results, traits }));
}

describe("worksView", () => {
  it("shows the score, its range, the ads behind it and the cost beside the other ads", () => {
    const view = worksView([...ads("video", 6, 40), ...ads("image", 6, 16), ...ads("carousel", 1, 5)], "orders");
    expect(view).toMatchObject({
      meta: "13 Meta ads, last 12 months",
      resultName: "Orders",
      costName: "Cost per order",
    });
    expect(view?.rows.map((row) => [row.name, row.verdict.word, row.ads])).toEqual([
      ["Video", "Does better", "6 vs 7"],
      ["Image", "Does worse", "6 vs 7"],
      ["Carousel", "Too little data", "1 vs 12"],
    ]);
    expect(view?.rows[0]).toMatchObject({
      kind: "Format",
      results: { kind: "shown", text: "240" },
      cost: { kind: "shown", text: "₹250" },
    });
    expect(view?.rows[2]).toMatchObject({ score: "Not scored", range: null });
  });

  it("says so when only the ads that spent the most were read", () => {
    expect(worksView(ads("video", LIMITS.adScoreHistoryRows, 1), "orders")?.meta).toBe(
      "Only the 5,000 Meta ads that spent the most, last 12 months",
    );
  });

  it("counts leads for a client that sells through leads, and shows nothing without past ads", () => {
    expect(worksView(ads("video", 1, 2), "leads")).toMatchObject({ resultName: "Leads", costName: "Cost per lead" });
    expect(worksView(ads("video", 1, 2), "leads")?.rows[0]).toMatchObject({
      ads: "None to compare",
      results: { kind: "absent" },
    });
    expect(worksView([], "orders")).toBeNull();
  });
});

describe("scoreView", () => {
  const graded: PreScore = {
    kind: "graded",
    score: 61,
    low: 54,
    high: 67,
    strength: "early",
    result: "orders",
    months: 12,
    parts: [
      { trait: { kind: "format", value: "video" }, score: 62, ads: 8, results: 778 },
      { trait: { kind: "offer", value: "percent_off" }, score: 60, ads: 5, results: 447 },
    ],
  };

  it("names what a draft ad's score rests on", () => {
    expect(scoreView(graded)).toEqual({
      score: "61",
      basis: "Early sign, likely 54 to 67. Video 62 (8 ads), Percent off 60 (5 ads)",
    });
  });

  it("never shows a number when there is too little data or an older score", () => {
    expect(scoreView({ kind: "not_enough_history", ads: 1 })).toMatchObject({ score: "Too little data" });
    expect(scoreView({ kind: "older_method" })).toMatchObject({ score: "Not scored" });
  });
});

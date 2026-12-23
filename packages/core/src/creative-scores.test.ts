import { describe, expect, it } from "vitest";
import {
  adTraits,
  preScore,
  preScoreSchema,
  rankTraits,
  textTraits,
  traitEvidence,
  verdictOf,
  type PastAd,
  type ScoredFormat,
} from "./creative-scores.ts";

const video = { kind: "format", value: "video" } as const;

type Batch = {
  readonly campaign: string;
  readonly format: ScoredFormat | null;
  readonly count: number;
  readonly results: number;
  readonly spendPaise?: number;
};

function ads({ campaign, format, count, results, spendPaise = 1_000_000 }: Batch): PastAd[] {
  const ad = { campaign, spendPaise, results, traits: { format, angles: null, offer: null } };
  return Array.from({ length: count }, () => ad);
}

describe("textTraits", () => {
  it.each([
    ["Diwali gift hampers, flat 20% off", ["gifting", "festival"], "percent_off"],
    ["Quilts from ₹999. Free shipping across India.", ["price"], "free_delivery"],
    ["Free delivery over ₹999", [], "free_delivery"],
    ["Loved by 12,000 families", ["social_proof"], "none"],
    ["Tired of waking up hot? Pure cotton keeps you cool.", ["quality", "problem_solution"], "none"],
    ["₹500 off on your first order", [], "amount_off"],
    ["Buy 2, get 1 pillow cover", [], "bundle"],
    ["100% cotton bed covers", ["quality"], "none"],
    ["Sleep in the cold", [], "none"],
    ["Rated 4.8 stars by 2,300 happy customers", ["social_proof"], "none"],
    ["Starting at Rs. 499, starting from ₹299", ["price"], "none"],
    ["Save ₹300 with our bestselling combo", ["social_proof"], "amount_off"],
    ["Hand-woven for Karwa Chauth", ["quality", "festival"], "none"],
  ])("reads the angles and the offer of %j", (text, angles, offer) => {
    expect(textTraits(text)).toEqual({ angles, offer });
  });

  it("keeps an ad with no text and an unknown format out of every comparison", () => {
    expect(adTraits({ format: "Dynamic", title: "Diwali", body: null })).toEqual({
      format: null,
      angles: null,
      offer: null,
    });
    expect(adTraits({ format: "Video", title: "Diwali", body: "Soft quilts" })).toEqual({
      format: "video",
      angles: ["festival"],
      offer: "none",
    });
  });
});

describe("traitEvidence", () => {
  it("compares ads only with other ads in the same campaign", () => {
    const history = [
      ...ads({ campaign: "cheap", format: "video", count: 6, results: 20 }),
      ...ads({ campaign: "cheap", format: "image", count: 6, results: 20 }),
      ...ads({ campaign: "dear", format: "image", count: 20, results: 2 }),
    ];
    const evidence = traitEvidence(history, video);
    expect(evidence).toMatchObject({ ads: 6, otherAds: 6, campaigns: 1, results: 120, costPaise: 50_000 });
    expect(evidence.otherCostPaise).toBe(50_000);
    expect(evidence.score).toMatchObject({ score: 50, strength: "solid" });
  });

  it("scores a format that keeps winning above the usual, with a range that stays above it", () => {
    const history = ["a", "b"].flatMap((campaign) => [
      ...ads({ campaign, format: "video", count: 6, results: 40 }),
      ...ads({ campaign, format: "image", count: 6, results: 16 }),
    ]);
    const { score, costPaise, otherCostPaise } = traitEvidence(history, video);
    expect(score).toMatchObject({ strength: "solid" });
    expect(score === null ? null : verdictOf(score)).toBe("better");
    expect([costPaise, otherCostPaise]).toEqual([25_000, 62_500]);
    const image = traitEvidence(history, { kind: "format", value: "image" }).score;
    expect(image === null ? null : verdictOf(image)).toBe("worse");
    expect(Number(score?.score) + Number(image?.score)).toBe(100);
  });

  it("gives the same win a wider range and a score nearer 50 when only a few ads show it", () => {
    const many = [
      ...ads({ campaign: "a", format: "video", count: 12, results: 40 }),
      ...ads({ campaign: "a", format: "image", count: 12, results: 16 }),
    ];
    const few = [
      ...ads({ campaign: "a", format: "video", count: 2, results: 40 }),
      ...ads({ campaign: "a", format: "image", count: 2, results: 16 }),
    ];
    const solid = traitEvidence(many, video).score;
    const early = traitEvidence(few, video).score;
    expect(early?.strength).toBe("early");
    expect(Number(early?.score)).toBeLessThan(Number(solid?.score));
    expect(Number(early?.high) - Number(early?.low)).toBeGreaterThan(Number(solid?.high) - Number(solid?.low));
    expect(early === null || early === undefined ? null : verdictOf(early)).toBe("unclear");
  });

  it("gives no score to one ad, to few results, or to a format with nothing to compare", () => {
    const image = ads({ campaign: "a", format: "image", count: 9, results: 40 });
    const score = (batch: PastAd[]) => traitEvidence([...image, ...batch], video).score;
    expect(score(ads({ campaign: "a", format: "video", count: 1, results: 90 }))).toBeNull();
    expect(score(ads({ campaign: "a", format: "video", count: 3, results: 1, spendPaise: 10_000 }))).toBeNull();
    expect(score(ads({ campaign: "b", format: "video", count: 9, results: 40 }))).toBeNull();
    expect(score([])).toBeNull();
  });

  it("counts a format that spent and sold nothing as worse, not as unknown", () => {
    const history = [
      ...ads({ campaign: "a", format: "video", count: 8, results: 0 }),
      ...ads({ campaign: "a", format: "image", count: 8, results: 30 }),
    ];
    const evidence = traitEvidence(history, video);
    expect(evidence).toMatchObject({ results: 0, costPaise: null, otherCostPaise: null });
    expect(evidence.score === null ? null : verdictOf(evidence.score)).toBe("worse");
  });

  it("never reaches 0 or 100, so an ad with a one-sided trait still gets a usable score", () => {
    const history = [
      ...ads({ campaign: "a", format: "video", count: 20, results: 40 }),
      ...ads({ campaign: "a", format: "image", count: 20, results: 0 }),
    ];
    const scored = (format: "video" | "image") =>
      preScore({ history, result: "orders", traits: { format, angles: null, offer: null } });
    expect(scored("video")).toMatchObject({ kind: "graded", score: 99, high: 99 });
    expect(scored("image")).toMatchObject({ kind: "graded", score: 1, low: 1 });
  });

  it("ranks scored traits first and leaves thin ones last without a score", () => {
    const history = [
      ...ads({ campaign: "a", format: "video", count: 6, results: 40 }),
      ...ads({ campaign: "a", format: "image", count: 6, results: 16 }),
      ...ads({ campaign: "a", format: "carousel", count: 1, results: 90 }),
    ];
    const ranked = rankTraits(history);
    expect(ranked.map(({ trait }) => trait.value)).toEqual(["video", "image", "carousel"]);
    expect(ranked.map(({ score }) => score === null)).toEqual([false, false, true]);
  });
});

describe("preScore", () => {
  const traits = { format: "video", angles: ["gifting" as const], offer: null } as const;

  it("says how little there is when no part of the ad has a score", () => {
    const history = ads({ campaign: "a", format: "video", count: 3, results: 40 });
    expect(preScore({ history, result: "orders", traits })).toEqual({ kind: "not_enough_history", ads: 3 });
  });

  it("averages the parts that have a score and names each one", () => {
    const text = (angles: readonly "gifting"[]) => ({ format: null, angles, offer: null });
    const gift = { campaign: "b", spendPaise: 1_000_000 };
    const history = [
      ...ads({ campaign: "a", format: "video", count: 6, results: 40 }),
      ...ads({ campaign: "a", format: "image", count: 6, results: 16 }),
      ...Array.from({ length: 6 }, () => ({ ...gift, results: 16, traits: text(["gifting"]) })),
      ...Array.from({ length: 6 }, () => ({ ...gift, results: 40, traits: text([]) })),
    ];
    const score = preScore({ history, result: "leads", traits });
    expect(score).toMatchObject({ kind: "graded", score: 50, strength: "solid", result: "leads", months: 12 });
    expect(score.kind === "graded" ? score.parts.map((part) => part.trait.value) : []).toEqual(["video", "gifting"]);
    expect(preScoreSchema.parse(score)).toEqual(score);
  });

  it("reads scores stored by the older method without showing them as current", () => {
    expect(preScoreSchema.parse({ kind: "scored", score: 88, ads: 40, months: 12 })).toEqual({ kind: "older_method" });
    const thin = { kind: "not_enough_history", ads: 2 };
    expect(preScoreSchema.parse(thin)).toEqual(thin);
  });
});

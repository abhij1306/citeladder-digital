import { describe, expect, it } from "vitest";
import { evidenceMoved, evidenceNumbers, mentionsIn, unsourcedMentions } from "./numbers.ts";

describe("mentionsIn", () => {
  it("reads rupees, lakh, thousands, percentages and multiples", () => {
    expect(
      mentionsIn("Move ₹15,000 and ₹1.5L; CTR down 32%; 1.4× better; 12K clicks; Rs 2 crore").map((m) => m.text),
    ).toEqual(["₹15,000", "₹1.5L", "32%", "1.4×", "12K", "Rs 2 crore"]);
  });

  it("ignores digits inside words", () => {
    expect(mentionsIn("Q4 v2 campaign h264")).toEqual([]);
  });
});

describe("unsourcedMentions", () => {
  const sourced = evidenceNumbers([
    { rows: 3, snapshot: [{ claimed: 58, matched: 41, spend_paise: 1_523_400, share: "₹4.8L" }] },
    { result: { lost_budget: 0.3412, ratio: 1.43 } },
  ]);

  it("accepts numbers shown at the evidence's precision", () => {
    expect(
      unsourcedMentions("58 claimed, 41 matched, ₹15,234 spent, 34% lost to budget, 1.4× return, ₹4.8L share", sourced),
    ).toEqual([]);
  });

  it("keeps rounded lakh, crore and thousand amounts within 5 %", () => {
    expect(unsourcedMentions("₹1 crore", evidenceNumbers([{ paise: 600_000_000 }]))).toEqual(["₹1 crore"]);
    expect(unsourcedMentions("₹1 crore", evidenceNumbers([{ paise: 1_020_000_000 }]))).toEqual([]);
  });

  it("names every number the evidence does not hold", () => {
    expect(unsourcedMentions("61 claimed; spend ₹16,000; 40% lost", sourced)).toEqual(["61", "₹16,000", "40%"]);
  });
});

describe("evidenceMoved", () => {
  const before = [{ snapshot: [{ claimed: 58, matched: 41 }] }];

  it("is true when a shared number moved by at least 20 %", () => {
    expect(evidenceMoved(before, [{ snapshot: [{ claimed: 70, matched: 41 }] }])).toBe(true);
    expect(evidenceMoved([{ value: 0 }], [{ value: 3 }])).toBe(true);
  });

  it("compares numbers that Postgres returned as strings", () => {
    expect(evidenceMoved([{ spend_paise: "500000" }], [{ spend_paise: "1500000" }])).toBe(true);
  });

  it("is false for small moves or numbers with no counterpart", () => {
    expect(evidenceMoved(before, [{ snapshot: [{ claimed: 60, matched: 44 }] }])).toBe(false);
    expect(evidenceMoved(before, [{ other: 999 }])).toBe(false);
  });
});

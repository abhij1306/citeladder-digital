import { demoCompetitorData } from "@citeladder/mocks-server/competitors";
import { describe, expect, it } from "vitest";
import { loadCheck } from "./catalog.ts";
import { copiedFrom, sentencesOf } from "./overlap.ts";

const copies = demoCompetitorData().ads.flatMap((ad) => (ad.copyText === null ? [] : [ad.copyText]));
const check = await loadCheck("competitor_ads");
const briefs = check.scenarios
  .flatMap((scenario) => scenario.actions)
  .map((action) => {
    const proposal = action["proposal"];
    return typeof proposal === "object" && proposal !== null && "brief" in proposal ? String(proposal.brief) : "";
  });

describe("competitor brief overlap", () => {
  it("writes every scripted competitor brief in its own words", () => {
    expect(briefs.length).toBeGreaterThan(0);
    for (const brief of briefs) {
      expect(brief.length).toBeGreaterThan(0);
      expect(copiedFrom(brief, copies)).toEqual([]);
    }
  });

  it("catches a sentence lifted from a competitor ad, whatever its case and punctuation", () => {
    const lifted = "Our new range. three bed cover sets for the price of two, while stocks last!";
    expect(copiedFrom(lifted, copies)).toContain("three bed cover sets for the price of two while stocks last");
  });

  it("catches a long run of a competitor's words inside a longer sentence", () => {
    const paraphrase = "Try ours: percale bed cover sets that stay crisp wash after wash, made in Panipat.";
    expect(copiedFrom(paraphrase, copies).length).toBeGreaterThan(0);
  });

  it("splits sentences on their end marks and normalises words", () => {
    expect(sentencesOf("Rated 4.8 by 12,000 homes: crisp sets. Free shipping!")).toEqual([
      "rated 4 8 by 12 000 homes",
      "crisp sets",
      "free shipping",
    ]);
  });
});

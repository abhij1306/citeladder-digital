import { describe, expect, it } from "vitest";
import { COMPETITOR_AS_OF, demoCompetitorData, solidPng } from "./competitors.ts";

const data = demoCompetitorData();
const DAY_MS = 86_400_000;
const days = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / DAY_MS;
const nameOf = new Map(data.competitors.map((competitor) => [competitor.id, competitor.name]));

describe("demo competitor ads", () => {
  it("has 4 competitors and 40 captured ads with dates, the same on every run", () => {
    expect(data.competitors.map((competitor) => [competitor.name, competitor.source])).toEqual([
      ["Rival Linen Co", "citeladder"],
      ["Little Nest Store", "citeladder"],
      ["Cosy Weave", "citeladder"],
      ["Softloom Home", "manual"],
    ]);
    expect(data.ads).toHaveLength(40);
    expect(demoCompetitorData()).toEqual(data);
    for (const ad of data.ads) {
      expect(ad.startDate <= ad.firstSeen && ad.firstSeen <= ad.lastSeenActive, ad.copyText).toBe(true);
      expect(ad.lastSeenActive <= COMPETITOR_AS_OF).toBe(true);
    }
    expect(new Set(data.ads.map((ad) => ad.id)).size).toBe(40);
    expect(new Set(data.ads.map((ad) => ad.copyText)).size).toBe(40);
  });

  it("carries the signals the weekly check looks for", () => {
    const longRunners = data.ads.filter((ad) => ad.status === "running" && days(ad.startDate, ad.lastSeenActive) >= 30);
    expect(longRunners).toHaveLength(8);
    const socialProofOwners = new Set(
      longRunners.filter((ad) => ad.tags.angles.includes("social_proof")).map((ad) => nameOf.get(ad.competitorId)),
    );
    expect([...socialProofOwners]).toEqual(["Rival Linen Co", "Little Nest Store", "Cosy Weave"]);
    const quilts = data.ads.filter((ad) => ad.tags.offer === "Flat 30% off quilts");
    expect(quilts).toHaveLength(5);
    expect(days(quilts[0]?.startDate ?? "", quilts[4]?.startDate ?? "")).toBeLessThanOrEqual(14);
    expect(data.ads.filter((ad) => ad.status === "unknown")).toHaveLength(1);
  });

  it("re-checks most running ads in the week before the as-of Monday and leaves two due", () => {
    const lastCheck = new Map<string, string>();
    for (const check of data.checks) {
      const previous = lastCheck.get(check.adId) ?? "";
      if (check.checkedAt > previous) lastCheck.set(check.adId, check.checkedAt);
    }
    const due = data.ads.filter(
      (ad) => ad.status === "running" && days((lastCheck.get(ad.id) ?? "").slice(0, 10), COMPETITOR_AS_OF) > 7,
    );
    expect(due.map((ad) => ad.tags.hook)).toEqual(["Free shipping on towels", "Name it, gift it"]);
  });

  it("draws a real PNG for each ad asset", () => {
    const png = solidPng(0xb5485d);
    expect([...png.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(png.byteLength).toBeLessThan(1_024);
  });
});

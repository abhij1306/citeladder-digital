import { CHECK_DEFAULTS } from "@citeladder/core";
import type { CompetitorAdsBoard } from "@citeladder/db";
import { demoCompetitorData } from "@citeladder/mocks-server/competitors";
import { describe, expect, it } from "vitest";
import { competitorAdsView } from "./competitor-ads";

const data = demoCompetitorData();
const names = new Map(data.competitors.map((competitor) => [competitor.id, competitor.name]));

function board(asOf: string): CompetitorAdsBoard {
  return {
    asOf,
    thresholds: CHECK_DEFAULTS.competitor_ads.thresholds,
    competitors: data.competitors.map((competitor) => ({ id: competitor.id, name: competitor.name })),
    briefs: [],
    ads: data.ads.map((ad) => ({
      id: ad.id,
      competitorId: ad.competitorId,
      competitor: names.get(ad.competitorId) ?? "",
      platform: ad.platform,
      format: ad.format,
      status: ad.status,
      startDate: ad.startDate,
      firstSeen: ad.firstSeen,
      lastSeenActive: ad.lastSeenActive,
      copyText: ad.copyText,
      landingUrl: ad.landingUrl,
      adUrl: ad.adUrl,
      asset: "image",
      tags: { ...ad.tags, angles: [...ad.tags.angles] },
      checks: data.checks
        .filter((check) => check.adId === ad.id)
        .map((check) => ({ at: new Date(check.checkedAt), status: check.status }))
        .toSorted((left, right) => right.at.getTime() - left.at.getTime()),
    })),
  };
}

const scope = { clientId: "demo", timeZone: "Asia/Kolkata" };

describe("competitor ads brief", () => {
  it("flags the demo signals for the week before the data's as-of day", () => {
    const view = competitorAdsView(board("2026-12-01"), scope);
    const { brief } = view;
    expect(brief.week).toBe("24 Nov 2026 to 30 Nov 2026");
    expect(brief.thin).toBe(false);
    expect(brief.longRunners).toHaveLength(8);
    expect(brief.longRunners[0]).toMatchObject({ competitor: "Rival Linen Co", daysRunning: 68 });
    expect(brief.sharedAngles).toEqual([
      { angle: "Social proof", competitors: ["Cosy Weave", "Little Nest Store", "Rival Linen Co"] },
    ]);
    expect(brief.newAngles.map((ad) => [ad.competitor, ad.angles])).toEqual([["Cosy Weave", ["festival", "gifting"]]]);
    expect(brief.testedHard).toEqual([{ competitor: "Rival Linen Co", concept: "Flat 30% off quilts", variants: 5 }]);
    expect(view.recheckDue).toBe(2);
    expect(view.ads.filter((ad) => ad.recheckDue).map((ad) => ad.hook)).toEqual([
      "Free shipping on towels",
      "Name it, gift it",
    ]);
  });

  it("says coverage is thin when nothing was captured or re-checked in the week", () => {
    const view = competitorAdsView(board("2026-12-29"), scope);
    expect(view.brief.thin).toBe(true);
    expect(view.brief.seen).toBe(0);
  });

  it("keeps an unknown run length and an untagged ad out of the signals", () => {
    const base = board("2026-12-01");
    const [first, ...rest] = base.ads;
    if (first === undefined) throw new Error("demo has ads");
    const untagged = {
      ...first,
      lastSeenActive: null,
      tags: { angles: [], offer: null, product_category: null, hook: null },
    };
    const view = competitorAdsView({ ...base, ads: [untagged, ...rest] }, scope);
    const shown = view.ads.find((ad) => ad.id === first.id);
    expect(shown).toMatchObject({ days: { kind: "absent", reason: "not_measured" }, longRunner: false, tagged: false });
    expect(view.brief.longRunners).toHaveLength(7);
    expect(view.brief.sharedAngles).toEqual([]);
  });
});

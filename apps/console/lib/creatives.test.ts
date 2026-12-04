import type { CreativeHealth, CreativesData } from "@citeladder/db";
import { describe, expect, it } from "vitest";
import { creativeStatus, creativesView } from "./creatives";

function creative(fields: Partial<CreativeHealth> & Pick<CreativeHealth, "ref" | "name">): CreativeHealth {
  return {
    platform: fields.ref.split(":")[0] ?? "meta",
    format: "Video",
    channel: "meta_ads",
    spendPaise: 1_000_000,
    weeklyImpressions: [1000, 1000, 1000],
    weeklyClicks: [22, 18, 13],
    ...fields,
  };
}

const data: CreativesData = {
  hasCreatives: true,
  windowEnd: "2026-12-01",
  dropPct: 30,
  rows: [
    creative({ ref: "meta:1", name: "Gifting reel v2", spendPaise: 1_221_412 }),
    creative({ ref: "meta:2", name: "AC blanket", weeklyClicks: [19, 17, 15], spendPaise: 678_247 }),
    creative({ ref: "google:3", name: "Gifting reel v2 ", platform: "google", spendPaise: 187_215 }),
    creative({
      ref: "google:4",
      name: "RSA",
      platform: "google",
      format: "Search",
      spendPaise: 100_000,
      weeklyImpressions: [0, 100, 0],
    }),
  ],
  actions: [
    { id: "a1", title: 'Retire "Gifting reel v2" on Meta', type: "retire_creative", creative: "meta:1" },
    { id: "a2", title: "Brief new AC blanket creatives", type: "creative_brief", creative: "meta:2" },
  ],
  summary: null,
};

describe("creatives view", () => {
  it("rates fatigue from the first to the last week against the check's drop threshold", () => {
    expect(creativeStatus([0.022, 0.013], 30)).toEqual({ word: "Tired", tone: "negative" });
    expect(creativeStatus([0.019, 0.015], 30)).toEqual({ word: "Tiring", tone: "warning" });
    expect(creativeStatus([0.014, 0.017], 30)).toEqual({ word: "Fresh", tone: "positive" });
    expect(creativeStatus([null, 0.01, null], 30)).toBeNull();
  });

  it("joins one creative across platforms, links its AI note and keeps unknown weeks unknown", () => {
    const view = creativesView(data, { clientId: "demo", timeZone: "Asia/Kolkata" });
    expect(view.meta).toBe("Last 7 weeks to 30 Nov 2026 · Meta, YouTube, Google");
    expect(view.cards.map((card) => [card.name, card.kind, card.spend, card.status?.word])).toEqual([
      ["Gifting reel v2", "Video · Meta, YouTube", "₹14,086", "Tired"],
      ["AC blanket", "Video · Meta", "₹6,782", "Tiring"],
      ["RSA", "Search · Google", "₹1,000", undefined],
    ]);
    expect(view.cards[0]?.ctr).toEqual({ kind: "shown", text: "2.2% → 1.3%" });
    expect(view.cards[0]?.note).toEqual({ text: 'Retire "Gifting reel v2" on Meta', href: "/c/demo/actions/a1" });
    expect(view.cards[1]?.note?.href).toBe("/c/demo/actions/a2");
    expect(view.cards[2]?.ctr).toEqual({ kind: "absent", reason: "not_measured" });
    expect(view.cards[2]?.bars).toEqual([null, 0.18, null]);
  });

  it("keeps creatives without a name as separate cards", () => {
    const unnamed = {
      ...data,
      rows: [creative({ ref: "meta:7", name: " " }), creative({ ref: "meta:8", name: "" })],
      actions: [],
    };
    expect(creativesView(unnamed, { clientId: "demo", timeZone: "Asia/Kolkata" }).cards).toHaveLength(2);
  });
});

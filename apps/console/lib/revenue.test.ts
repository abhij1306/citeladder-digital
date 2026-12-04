import type { ChannelSummary, RevenueTruthData } from "@citeladder/db";
import { describe, expect, it } from "vitest";
import { insightWindow } from "./insights";
import { overClaim, revenueView } from "./revenue";

const months = insightWindow(undefined, { today: "2026-12-04", timeZone: "Asia/Kolkata" });

function channel(overrides: Partial<ChannelSummary> & Pick<ChannelSummary, "channel">): ChannelSummary {
  return {
    spendPaise: null,
    reach: null,
    sent: null,
    clicks: null,
    orders: 0,
    revenuePaise: 0,
    claimedOrders: null,
    claimedRevenuePaise: null,
    ...overrides,
  };
}

const summary = {
  text: "Meta claims 58 orders; 41 match Shopify.",
  finishedAt: new Date("2026-12-01T00:30:00Z"),
  actionIds: ["a1"],
};

const data: RevenueTruthData = {
  hasOrders: true,
  totals: {
    shopifyOrders: 402,
    shopifyRevenuePaise: 96_000_000,
    matchedOrders: 214,
    matchedRevenuePaise: 48_000_000,
    claimedRevenuePaise: 61_300_000,
    overClaimedOrders: 38,
    unmatched: [
      { source: "organic", orders: 52, revenuePaise: 13_000_000 },
      { source: "direct", orders: 96, revenuePaise: 23_000_000 },
      { source: "ai_assistant", orders: 9, revenuePaise: 2_400_000 },
    ],
  },
  channels: [
    channel({
      channel: "meta_ads",
      orders: 96,
      revenuePaise: 21_000_000,
      claimedOrders: 168,
      claimedRevenuePaise: 29_000_000,
    }),
    channel({
      channel: "whatsapp",
      orders: 31,
      revenuePaise: 7_100_000,
      claimedOrders: 31,
      claimedRevenuePaise: 7_100_000,
    }),
    channel({ channel: "social", orders: 4, revenuePaise: 900_000 }),
  ],
  summary,
};

const scope = { clientId: "demo_home_textiles", timeZone: "Asia/Kolkata", window: months };

describe("Revenue truth view", () => {
  it("shows the four KPI cards, with over-claimed labelled as an estimate", () => {
    const view = revenueView(data, scope);
    expect(view.kpis.map((kpi) => [kpi.label, kpi.value])).toEqual([
      ["Shopify revenue", { kind: "shown", text: "₹9.6L" }],
      ["Matched to a campaign", { kind: "shown", text: "₹4.8L" }],
      ["Claimed by platforms", { kind: "shown", text: "₹6.1L" }],
      ["Over-claimed (estimate)", { kind: "shown", text: "38 orders" }],
    ]);
    expect(view.kpis[0]?.hint).toBe("402 orders, 1–30 Nov 2026. Source of truth.");
  });

  it("links the AI summary to its one Action and stamps the run time in the client's time zone", () => {
    expect(revenueView(data, scope).summary).toEqual({
      text: "Meta claims 58 orders; 41 match Shopify.",
      meta: "Revenue truth check · 1 Dec 2026, 06:00",
      action: { label: "Review Action", href: "/c/demo_home_textiles/actions/a1" },
    });
    const many = revenueView({ ...data, summary: { ...summary, actionIds: ["a1", "a2"] } }, scope);
    expect(many.summary?.action).toEqual({ label: "See Actions", href: "/c/demo_home_textiles/actions" });
    expect(revenueView({ ...data, summary: null }, scope).summary).toBeNull();
    const october = insightWindow("2026-10", { today: "2026-12-04", timeZone: "Asia/Kolkata" });
    expect(revenueView(data, { ...scope, window: october }).summary).toBeNull();
  });

  it("charts claims in rupees with gaps for channels that report none, and describes the same numbers", () => {
    const { chart } = revenueView(data, scope);
    expect(chart.bars).toEqual([
      { channel: "Meta ads", claimed: 290_000, matched: 210_000 },
      { channel: "WhatsApp", claimed: 71_000, matched: 71_000 },
      { channel: "Social, organic", claimed: null, matched: 9000 },
    ]);
    expect(chart.description).toBe(
      "Meta ads claimed ₹2.9L, ₹2.1L matched. WhatsApp claimed ₹71K, ₹71K matched. Social, organic is not reported by the platform; ₹9K matched.",
    );
    expect(chart.claimedTotal).toEqual({ kind: "shown", text: "₹6.1L" });
  });

  it("lists orders with no campaign by landing source, largest first", () => {
    expect(revenueView(data, scope).unmatched).toEqual({
      meta: "157 orders · ₹3.8L",
      rows: [
        { key: "direct", label: "Direct and brand search", orders: "96", revenue: "₹2.3L" },
        { key: "organic", label: "Organic search", orders: "52", revenue: "₹1.3L" },
        { key: "ai_assistant", label: "AI assistants (ChatGPT, Perplexity)", orders: "9", revenue: "₹24K" },
      ],
    });
  });

  it("fills the By channel table: the estimate only on paid channels, over-claim against matched orders", () => {
    const rows = revenueView(data, scope).table;
    expect(rows.map((row) => [row.label, row.claimed, row.matched, row.elsewhere, row.overClaim])).toEqual([
      [
        "Meta ads",
        { kind: "shown", text: "168" },
        "96",
        { kind: "shown", text: "38" },
        { kind: "measured", tone: "warning", text: "+75%" },
      ],
      [
        "WhatsApp",
        { kind: "shown", text: "31" },
        "31",
        { kind: "absent", reason: "not_applicable" },
        { kind: "measured", tone: "positive", text: "0%" },
      ],
      [
        "Social, organic",
        { kind: "absent", reason: "not_measured" },
        "4",
        { kind: "absent", reason: "not_applicable" },
        { kind: "absent" },
      ],
    ]);
    expect(overClaim(channel({ channel: "email", claimedOrders: 0, orders: 0 }))).toEqual({
      kind: "measured",
      tone: "positive",
      text: "0%",
    });
    expect(overClaim(channel({ channel: "email", claimedOrders: 3, orders: 0 }))).toEqual({
      kind: "measured",
      tone: "warning",
      text: "None matched",
    });
    expect(overClaim(channel({ channel: "email", claimedOrders: 20, orders: 22 }))).toMatchObject({ text: "0%" });
  });
});

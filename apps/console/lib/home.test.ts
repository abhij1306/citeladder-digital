import type { ChannelSummary, HomeData, HomeKpis } from "@citeladder/db";
import { describe, expect, it } from "vitest";
import { channelRows, homeView, revenueChange } from "./home";
import { insightWindow } from "./insights";

const months = insightWindow(undefined, { today: "2026-12-04", timeZone: "Asia/Kolkata" });

const november: HomeKpis = {
  orders: 402,
  matchedOrders: 214,
  matchedRevenuePaise: 48_000_000,
  spendPaise: 12_640_000,
  returnOnSpend: 3.797,
  newContacts: 1240,
};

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

const data: HomeData = {
  hasOrders: true,
  kpis: november,
  previous: { ...november, matchedRevenuePaise: 40_700_000 },
  channels: [
    channel({
      channel: "meta_ads",
      spendPaise: 7_800_000,
      reach: 410_000,
      clicks: 6200,
      orders: 96,
      revenuePaise: 21_000_000,
    }),
    channel({ channel: "google_ads", spendPaise: 4_200_000, clicks: 3100, orders: 61, revenuePaise: 14_000_000 }),
    channel({ channel: "email", sent: 18_400, clicks: 1050, orders: 22, revenuePaise: 4_800_000 }),
  ],
  running: [{ platform: "google", name: "Shopping: knitted bed cover sets", revenuePaise: 11_000_000 }],
  segments: [{ id: "repeat_buyers", name: "Repeat buyers", size: 1380 }],
  review: {
    open: 12,
    estimated: 4,
    impactPaise: 6_868_927,
    top: [
      {
        id: "a1",
        title: "Move ₹15,000 to Shopping",
        priority: "high",
        checkKey: "revenue_truth",
        skillTitle: null,
        fromAdDraft: false,
        fromPageCheck: false,
        impactPaise: 4_065_000,
      },
      {
        id: "a2",
        title: "Write a buying guide",
        priority: "medium",
        checkKey: "paid_vs_ai_answers",
        skillTitle: "Keyword audit",
        fromAdDraft: false,
        fromPageCheck: false,
        impactPaise: null,
      },
    ],
  },
  aiVisibility: { kind: "not_connected" },
};

describe("Home view", () => {
  it("labels the last complete month in the client's time zone and compares it with the month before", () => {
    expect(months).toMatchObject({
      label: "1–30 Nov 2026",
      comparison: "1–30 Nov 2026 · vs Oct",
      name: "November",
      previousName: "October",
      latest: true,
    });
    const current = insightWindow("2026-12", { today: "2026-12-04", timeZone: "Asia/Kolkata" });
    expect(current).toMatchObject({ label: "1–30 Nov 2026", latest: true });
    expect(insightWindow("2026-10", { today: "2026-12-04", timeZone: "Asia/Kolkata" }).latest).toBe(false);
    expect(months.period).toMatchObject({ from: "2026-11-01", to: "2026-11-30" });
    expect(insightWindow("2026-02", { today: "2026-12-04", timeZone: "Asia/Kolkata" }).label).toBe("1–28 Feb 2026");
    expect(insightWindow("bad", { today: "2026-03-02", timeZone: "Asia/Kolkata" }).label).toBe("1–28 Feb 2026");
  });

  it("shows the Home KPI row with the revenue change in a chip and its basis in the hint", () => {
    const view = homeView(data, months);
    expect(view.kpis.map((kpi) => [kpi.label, kpi.value])).toEqual([
      ["Attributed revenue", { kind: "shown", text: "₹4.8L" }],
      ["Spend", { kind: "shown", text: "₹1.26L" }],
      ["Return on spend", { kind: "shown", text: "3.8×" }],
      ["New contacts", { kind: "shown", text: "1,240" }],
    ]);
    expect(view.kpis[0]?.change).toEqual({ trend: "up", good: true, text: "18%" });
    expect(view.kpis[0]?.hint).toBe(
      "214 orders matched to a campaign by UTM or coupon, 1–30 Nov 2026. Change compared with October.",
    );
  });

  it("keeps unknown spend and return unknown, and shows no change without a previous month", () => {
    const view = homeView(
      {
        ...data,
        kpis: { ...november, spendPaise: null, returnOnSpend: null },
        previous: { ...november, matchedRevenuePaise: 0 },
      },
      months,
    );
    expect(view.kpis[1]?.value).toEqual({ kind: "absent", reason: "not_measured" });
    expect(view.kpis[2]?.value).toEqual({ kind: "absent", reason: "not_measured" });
    expect(view.kpis[0]?.change).toBeUndefined();
    expect(revenueChange(november, november)).toEqual({ trend: "flat", text: "±0%" });
    expect(revenueChange({ ...november, matchedRevenuePaise: 30_000_000 }, november)).toEqual({
      trend: "down",
      good: false,
      text: "37%",
    });
  });

  it("states how many Actions carry the estimate and ranks them with check names", () => {
    const view = homeView(data, months);
    expect(view.review.meta).toBe("12 to review, est. +₹68,689 a month from 4 with an estimate");
    expect(view.review.top.map((row) => [row.priority.word, row.title, row.check, row.impact])).toEqual([
      ["High", "Move ₹15,000 to Shopping", "Revenue truth", { kind: "shown", text: "+₹40,650" }],
      ["Medium", "Write a buying guide", "Keyword audit skill", { kind: "absent", reason: "not_measured" }],
    ]);
    expect(
      homeView({ ...data, review: { open: 2, estimated: 0, impactPaise: null, top: [] } }, months).review.meta,
    ).toBe("2 to review");
  });

  it("fills the By channel table and adds AI answers as not connected", () => {
    const rows = channelRows(data.channels, { kind: "not_connected" });
    const text = (value: { kind: string; text?: string; reason?: string }) => value.text ?? `(${value.reason})`;
    expect(
      rows.map((row) => [
        row.label,
        ...[row.spend, row.reach, row.clicks, row.orders, row.revenue, row.returnOn].map(text),
        row.runsOn,
      ]),
    ).toEqual([
      ["Meta ads", "₹78,000", "4.1L reach", "6,200", "96", "₹2.1L", "2.7×", "Meta Marketing API"],
      ["Google Ads", "₹42,000", "(not_measured)", "3,100", "61", "₹1.4L", "3.3×", "Google Ads API"],
      ["Email", "(not_applicable)", "18,400 sent", "1,050", "22", "₹48,000", "(not_applicable)", "Email engine"],
      [
        "AI answers",
        "(not_applicable)",
        "(not_connected)",
        "(not_connected)",
        "(not_connected)",
        "(not_connected)",
        "(not_applicable)",
        "CiteLadder",
      ],
    ]);
  });

  it("shows the latest CiteLadder mention rate on the AI answers row once visibility is read", () => {
    const [waiting] = channelRows([], { kind: "no_week" });
    expect(waiting?.reach).toEqual({ kind: "absent", reason: "not_measured" });
    const [row] = channelRows([], { kind: "week", week: "2026-11-30", mentionRate: 0.122, topics: 9 });
    expect(row?.reach).toEqual({ kind: "shown", text: "Named in 12% of answers" });
    expect([row?.clicks, row?.orders, row?.revenue]).toEqual(
      Array.from({ length: 3 }, () => ({ kind: "absent", reason: "not_measured" })),
    );
    expect(row?.spend).toEqual({ kind: "absent", reason: "not_applicable" });
  });

  it("labels running campaigns by channel and segment sizes by count", () => {
    const view = homeView(data, months);
    expect(view.running).toEqual([
      {
        key: "google:Shopping: knitted bed cover sets",
        channel: "Google Ads",
        name: "Shopping: knitted bed cover sets",
        result: { kind: "shown", text: "₹1.1L" },
      },
    ]);
    expect(view.segments).toEqual([
      { id: "repeat_buyers", name: "Repeat buyers", size: { kind: "shown", text: "1,380" } },
    ]);
  });
});

import { formatInr, periodRange } from "@citeladder/core";
import { campaignBoard, createClient, type CampaignSummary } from "@citeladder/db";
import { testDatabaseUrl } from "@citeladder/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDemoClient, runInline, type DemoClient } from "./test-support.ts";

const adminUrl = testDatabaseUrl();
const TZ = "Asia/Kolkata";
const query = {
  timeZone: TZ,
  period: periodRange({ kind: "month", month: "2026-11" }, TZ),
  week: periodRange({ kind: "days", days: 7, through: "2026-12-06" }, TZ),
};

function shown(campaign: CampaignSummary) {
  const rupees = (paise: number | null) => (paise === null ? null : formatInr(paise));
  return [
    campaign.platform,
    campaign.name,
    campaign.status,
    campaign.audience,
    rupees(campaign.spendPaise),
    campaign.clicks,
    campaign.orders,
    rupees(campaign.revenuePaise),
  ];
}

describe.skipIf(adminUrl === undefined)("campaign board on the demo client", () => {
  let demo: DemoClient;

  beforeAll(async () => {
    demo = await createDemoClient(adminUrl ?? "");
    await runInline(demo, { names: ["ingest_shopify", "ingest_ads", "pull_engines", "refresh"] });
  }, 180_000);

  afterAll(async () => {
    await demo.database.close();
  });

  it("lists campaigns live first with November spend, clicks and matched orders; unknown stays null", async () => {
    const board = await campaignBoard(demo.database.db, { ...query, clientId: demo.clientId });
    expect(board.hasHistory).toBe(true);
    expect(board.campaigns.map(shown)).toEqual([
      ["google", "Shopping: knitted bed cover sets", "live", null, "₹29,000", 2_200, 44, "₹1,10,000"],
      ["meta", "AC blankets, summer prospecting", "live", null, "₹38,000", 3_400, 41, "₹96,000"],
      [
        "whatsapp",
        "Abandoned checkout: WhatsApp",
        "live",
        "Checkout started, no order",
        "₹6,400",
        1_900,
        31,
        "₹71,000",
      ],
      ["google", "Search: brand and bed covers", "live", null, "₹2,200", 500, 17, "₹30,000"],
      ["email", "Welcome series", "live", "New subscribers", null, 600, 14, "₹29,000"],
      ["email", "Weekend sale reminder", "live", "Email opted in", null, 450, 8, "₹19,000"],
      ["social", "Cushion cover styling reels", "live", "Instagram, Pinterest", null, 840, 4, "₹9,000"],
      ["google", "YouTube: gifting", "live", null, "₹10,800", 400, 0, "₹0"],
      ["meta", "ZOLA king set, retargeting", "live", null, null, null, null, null],
      ["email", "Baby gift sets launch", "scheduled", "Baby product buyers", null, null, null, null],
      ["whatsapp", "Winter throws, repeat buyers", "scheduled", "Repeat buyers, opted in", null, null, null, null],
      ["meta", "Diwali gifting", "paused", null, "₹40,000", 2_800, 55, "₹1,14,000"],
    ]);
  });

  it("puts this week's sends and posts on the calendar in time order", async () => {
    const board = await campaignBoard(demo.database.db, { ...query, clientId: demo.clientId });
    expect(
      board.calendar.map((entry) => [entry.scheduledAt.toISOString(), entry.platform, entry.title, entry.postChannel]),
    ).toEqual([
      ["2026-11-30T13:30:00.000Z", "social", "Reel: cushion cover styling", "instagram"],
      ["2026-12-01T04:30:00.000Z", "email", "Baby gift sets launch", null],
      ["2026-12-02T05:30:00.000Z", "whatsapp", "Winter throws, repeat buyers", null],
      ["2026-12-03T13:30:00.000Z", "social", "Carousel: bed cover sets", "instagram"],
      ["2026-12-05T04:30:00.000Z", "email", "Weekend sale reminder", null],
    ]);
  });

  it("reads only the requested client's schema", async () => {
    const otherId = `${demo.database.prefix}_other`;
    await createClient(demo.database.db, { client: { slug: otherId, name: "Other" }, actor: "test" });
    const other = await campaignBoard(demo.database.db, { ...query, clientId: otherId });
    expect(other).toEqual({ campaigns: [], calendar: [], hasHistory: false });
  });
});

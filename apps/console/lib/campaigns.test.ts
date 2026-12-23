import type { CalendarEntry, CampaignSummary } from "@citeladder/db";
import { describe, expect, it } from "vitest";
import { calendarDays, campaignViews, leadResults, statusLook, weekWindow, type EngineLinks } from "./campaigns";
import { rangeLabel } from "./date-labels";

const TZ = "Asia/Kolkata";
const NO_ENGINES: EngineLinks = { listmonk: null, listmonkWrites: false, postiz: null };
const ENGINES: EngineLinks = {
  listmonk: "https://mail.example.test",
  listmonkWrites: true,
  postiz: "https://social.example.test",
};

function campaign(overrides: Partial<CampaignSummary>): CampaignSummary {
  return {
    platform: "email",
    campaignId: "12",
    name: "Baby gift sets launch",
    status: "scheduled",
    audience: null,
    scheduledAt: null,
    spendPaise: null,
    clicks: null,
    orders: null,
    revenuePaise: null,
    ...overrides,
  };
}

describe("campaign rows", () => {
  it("formats money below a lakh in full and above in lakh, and keeps unknowns as absences", () => {
    const [ads, email] = campaignViews(
      [
        campaign({
          platform: "meta",
          campaignId: "120000001001",
          name: "AC blankets, summer prospecting",
          status: "live",
          spendPaise: 3_800_000,
          clicks: 3_400,
          orders: 41,
          revenuePaise: 11_000_000,
        }),
        campaign({ audience: "Baby product buyers" }),
      ],
      NO_ENGINES,
    );
    expect(ads).toMatchObject({
      ref: "meta:120000001001",
      tab: "ads",
      channel: "Meta ads",
      status: { tone: "positive", word: "Live" },
      audience: { kind: "absent", reason: "not_set" },
      spend: { kind: "shown", text: "₹38,000" },
      clicks: { kind: "shown", text: "3,400" },
      results: [
        { kind: "shown", text: "41" },
        { kind: "shown", text: "₹1.1L" },
      ],
      menu: { kind: "none" },
    });
    expect(email).toMatchObject({
      tab: "email",
      status: { tone: "info", word: "Scheduled" },
      audience: { kind: "shown", text: "Baby product buyers" },
      spend: { kind: "absent", reason: "not_applicable" },
      results: [
        { kind: "absent", reason: "not_measured" },
        { kind: "absent", reason: "not_measured" },
      ],
      menu: { kind: "email", connected: false, verbs: ["test"], editor: null },
    });
  });

  it("shows leads, customers and their value for a lead client, and no zeros before any lead arrives", () => {
    const campaigns = [campaign({ platform: "meta", campaignId: "m1" }), campaign({ campaignId: "m1" })];
    const unvalued = {
      platform: "meta" as const,
      campaignId: "m1",
      leads: 9,
      customers: 2,
      valuedCustomers: 0,
      revenuePaise: null,
    };
    const rows = [unvalued];
    const results = (hasLeads: boolean) =>
      campaignViews(campaigns, NO_ENGINES, leadResults({ hasLeads, rows })).map((row) => row.results);
    expect(results(true)).toEqual([
      [
        { kind: "shown", text: "9" },
        { kind: "shown", text: "2" },
        { kind: "absent", reason: "not_set" },
      ],
      [
        { kind: "shown", text: "0" },
        { kind: "shown", text: "0" },
        { kind: "absent", reason: "not_applicable" },
      ],
    ]);
    expect(results(false).flat()).toEqual(
      Array.from({ length: 6 }, () => ({ kind: "absent", reason: "not_measured" })),
    );
    const revenue = (valuedCustomers: number) => {
      const valued = { ...unvalued, valuedCustomers, revenuePaise: 12_000_000 };
      return campaignViews(campaigns, NO_ENGINES, leadResults({ hasLeads: true, rows: [valued] }))[0]?.results[2];
    };
    expect(revenue(1)).toEqual({ kind: "shown", text: "₹1.2L from 1 of 2" });
    expect(revenue(2)).toEqual({ kind: "shown", text: "₹1.2L" });
  });

  it("offers Listmonk writes and deep links only for engines that are connected", () => {
    const [email, fixtureEmail, live, social] = campaignViews(
      [
        campaign({}),
        campaign({ campaignId: "email_weekend_sale", status: "draft" }),
        campaign({ status: "live" }),
        campaign({ platform: "social", campaignId: "s" }),
      ],
      ENGINES,
    );
    expect(email?.menu).toEqual({
      kind: "email",
      connected: true,
      verbs: ["test"],
      editor: "https://mail.example.test/admin/campaigns/12",
    });
    expect(fixtureEmail?.menu).toEqual({ kind: "email", connected: true, verbs: ["schedule", "test"], editor: null });
    expect(live?.menu).toMatchObject({ verbs: ["pause", "test"] });
    expect(social?.menu).toEqual({ kind: "link", label: "Open in Postiz", href: "https://social.example.test" });
  });

  it("names unknown engine statuses in sentence case", () => {
    expect(statusLook("template_rejected")).toEqual({ tone: "negative", word: "Template rejected" });
    expect(statusLook("in_review")).toEqual({ tone: "neutral", word: "In review" });
  });
});

describe("week calendar", () => {
  const week = weekWindow("2026-12-03", { today: "2026-12-04", timeZone: TZ });

  it("starts on Monday and labels a range across months with a spaced en dash", () => {
    expect(week.range.from).toBe("2026-11-30");
    expect(week.range.to).toBe("2026-12-06");
    expect(week.label).toBe("30 Nov – 6 Dec 2026");
    expect(rangeLabel({ from: "2026-11-30", to: "2026-11-30" })).toBe("30 Nov 2026");
    expect(rangeLabel({ from: "2026-11-24", to: "2026-11-30" })).toBe("24–30 Nov 2026");
  });

  it("places sends on their local day, with Postiz links for posts", () => {
    const entries: CalendarEntry[] = [
      {
        platform: "social",
        ref: "ig_20261130",
        title: null,
        postChannel: "instagram",
        scheduledAt: new Date("2026-11-30T13:30:00Z"),
      },
      {
        platform: "email",
        ref: "email_baby_gift_launch",
        title: "Baby gift sets launch",
        postChannel: null,
        scheduledAt: new Date("2026-11-30T19:00:00Z"),
      },
    ];
    const days = calendarDays(entries, { week: week.range, timeZone: TZ, links: ENGINES });
    expect(days.map((day) => [day.label, day.items.map((item) => [item.channel, item.title, item.href])])).toEqual([
      ["Mon 30", [["Social", "Instagram post", "https://social.example.test/p/ig_20261130?share=true"]]],
      ["Tue 1", [["Email", "Baby gift sets launch", null]]],
      ["Wed 2", []],
      ["Thu 3", []],
      ["Fri 4", []],
      ["Sat 5", []],
      ["Sun 6", []],
    ]);
  });
});

describe("periods", () => {
  it("defaults to this week and ignores a malformed parameter", () => {
    const scope = { today: "2026-12-04", timeZone: TZ };
    expect(weekWindow("not-a-date", scope).range.from).toBe("2026-11-30");
  });
});

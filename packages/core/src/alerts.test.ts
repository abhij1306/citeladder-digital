import { describe, expect, it } from "vitest";
import {
  alertMessage,
  alertSettings,
  dailySummary,
  evaluateAlerts,
  teamMessageSchema,
  type AlertFacts,
  type SummaryFacts,
} from "./alerts.ts";
import { LIMITS } from "./limits.ts";
import { addDays } from "./time.ts";

const TODAY = "2026-12-01";
const days = (count: number) => Array.from({ length: count }, (_, index) => addDays(TODAY, index - count));
const steadySpend = days(42).map((date) => ({ date, spendPaise: 400_000 }));
const steadyOrders = days(42).map((date) => ({ date, orders: 10, revenuePaise: 2_000_000 }));

const FACTS: AlertFacts = {
  today: TODAY,
  sellsOnline: true,
  adsThrough: "2026-11-30",
  spend: steadySpend,
  orders: steadyOrders,
  lowStock: [],
  brokenConnections: [],
  highPriorityActions: [],
};
const DEFAULTS = alertSettings([]);

const spendOn = (date: string, spendPaise: number) =>
  steadySpend.map((day) => (day.date === date ? { date, spendPaise } : day));
const ordersOn = (date: string, over: { orders: number; revenuePaise: number }) =>
  steadyOrders.map((day) => (day.date === date ? { date, ...over } : day));
const rules = (facts: Partial<AlertFacts>, settings = DEFAULTS) =>
  evaluateAlerts({ ...FACTS, ...facts }, settings).map((alert) => alert.rule);

describe("evaluateAlerts", () => {
  it("stays quiet on steady numbers", () => {
    expect(rules({})).toEqual([]);
  });

  it("reports a spend jump with both figures", () => {
    const [alert] = evaluateAlerts({ ...FACTS, spend: spendOn("2026-11-30", 800_000) }, DEFAULTS);
    expect(alert).toMatchObject({ rule: "spend_spike", title: "Ad spend up 100%" });
    expect(alert?.detail).toContain("₹8,000 on");
    expect(alert?.detail).toContain("14-day average of ₹4,000");
  });

  it("follows the client's own threshold and switch", () => {
    const facts = { spend: spendOn("2026-11-30", 800_000) };
    expect(rules(facts, alertSettings([{ rule: "spend_spike", enabled: true, threshold: 150 }]))).toEqual([]);
    expect(rules(facts, alertSettings([{ rule: "spend_spike", enabled: false, threshold: 50 }]))).toEqual([]);
  });

  it("judges spend on the last full day of ad data, and not at all when that is stale", () => {
    const spend = spendOn("2026-11-29", 800_000).filter((day) => day.date <= "2026-11-29");
    expect(rules({ spend, adsThrough: "2026-11-29" })).toEqual(["spend_spike"]);
    expect(rules({ spend: spendOn("2026-11-20", 800_000), adsThrough: "2026-11-20" })).toEqual([]);
    expect(rules({ spend: [], adsThrough: null })).toEqual([]);
  });

  it("needs history and a minimum spend before it calls a jump", () => {
    const short = spendOn("2026-11-30", 800_000).slice(-5);
    const tiny = steadySpend.map((day) => ({ ...day, spendPaise: day.date === "2026-11-30" ? 9_000 : 1_000 }));
    expect(rules({ spend: short })).toEqual([]);
    expect(rules({ spend: tiny })).toEqual([]);
  });

  it("reports ad cost per order rising over a week", () => {
    const orders = steadyOrders.map((day) => (day.date >= "2026-11-24" ? { ...day, orders: 7 } : day));
    const [alert] = evaluateAlerts({ ...FACTS, orders }, DEFAULTS);
    expect(alert).toMatchObject({ rule: "cost_per_order_rise", title: "Ad cost per order up 43%" });
  });

  it("reports a revenue drop, and says the sync may have stopped when there are no orders", () => {
    const low = evaluateAlerts(
      { ...FACTS, orders: ordersOn("2026-11-30", { orders: 4, revenuePaise: 800_000 }) },
      DEFAULTS,
    );
    expect(low.map((alert) => alert.title)).toEqual(["Shopify revenue down 60%"]);
    const none = evaluateAlerts({ ...FACTS, orders: steadyOrders.slice(0, -1) }, DEFAULTS);
    expect(none.map((alert) => alert.title)).toEqual(["No Shopify orders yesterday"]);
    expect(none[0]?.detail).toContain("or the Shopify sync may have");
  });

  it("never judges a lead generation client on orders", () => {
    expect(rules({ sellsOnline: false, orders: steadyOrders.slice(0, -1) })).toEqual([]);
  });

  it("reports low stock under the limit, broken connections and high priority Actions", () => {
    const lowStock: AlertFacts["lowStock"] = [
      { channel: "amazon", productId: "1", title: "Bed cover", daysCover: 3.6 },
      { channel: "amazon", productId: "2", title: "Blanket", daysCover: 7 },
    ];
    const found = evaluateAlerts(
      {
        ...FACTS,
        lowStock,
        brokenConnections: [{ id: "c1", kind: "meta_ads", error: "Token expired" }],
        highPriorityActions: [{ id: "a1", title: "Move budget" }],
      },
      DEFAULTS,
    );
    expect(found.map((alert) => [alert.title, alert.detail])).toEqual([
      ["Meta Ads needs attention", "Token expired"],
      ["Ads run on low stock: Bed cover", "About 3 days of stock left on Amazon at the last 14 days' pace."],
      ["Move budget", "High priority, waiting for review."],
    ]);
  });
});

describe("alertMessage", () => {
  const alert = (title: string) => ({
    rule: "spend_spike" as const,
    subject: "ads",
    title,
    detail: "Detail.",
    path: "/campaigns",
  });

  it("puts one alert in the title and links to it", () => {
    expect(alertMessage("Acme", [alert("Ad spend up 60%")])).toEqual({
      title: "Acme: Ad spend up 60%",
      lines: ["Ad spend up 60%. Detail."],
      path: "/campaigns",
    });
    expect(alertMessage("Acme", [])).toBeNull();
  });

  it("groups many alerts in one message inside the line limit", () => {
    const message = alertMessage(
      "Acme",
      Array.from({ length: 12 }, (_, index) => alert(`Alert ${index}`)),
    );
    expect(message?.title).toBe("Acme: 12 alerts");
    expect(message?.lines).toHaveLength(LIMITS.teamMessageLines);
    expect(message?.lines.at(-1)).toBe("And 5 more in the Console.");
    expect(teamMessageSchema.safeParse(message).success).toBe(true);
  });
});

describe("dailySummary", () => {
  const facts: SummaryFacts = { ...FACTS, toReview: 12, highPriority: 5, alertTitles: ["Ad spend up 60%"] };

  it("gives yesterday's orders and spend with their averages, then what waits", () => {
    const summary = dailySummary("Acme", facts);
    expect(summary.lines).toEqual([
      "Shopify: ₹20,000 from 10 orders, 14-day average ₹20,000.",
      "Ads: ₹4,000 spent on Meta and Google, 14-day average ₹4,000.",
      "Actions: 12 to review, 5 high priority.",
      "Alerts: Ad spend up 60%.",
    ]);
  });

  it("says when ad data is behind and leaves out what a client does not have", () => {
    expect(dailySummary("Acme", { ...facts, adsThrough: "2026-11-28" }).lines[1]).toMatch(/^Ads: data reaches .*28/);
    const lead = dailySummary("Acme", { ...facts, sellsOnline: false, adsThrough: null, toReview: 0, alertTitles: [] });
    expect(lead.lines).toEqual(["Actions: nothing to review.", "Alerts: none in the last day."]);
  });
});

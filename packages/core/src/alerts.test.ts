import { describe, expect, it } from "vitest";
import {
  alertMessage,
  alertSettings,
  canRepeat,
  dailySummary,
  evaluateAlerts,
  teamMessageSchema,
  type AlertFacts,
  type GoalFact,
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
  ordersThrough: "2026-11-30",
  spend: steadySpend,
  orders: steadyOrders,
  goals: [],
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

const LOW_DAY = { date: "2026-11-30", orders: 1, revenuePaise: 100_000 };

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

  it("does not judge a week or an average that the data does not cover", () => {
    const oneDay = steadyOrders.filter((day) => day.date < "2026-11-24" || day.date === "2026-11-30");
    const burst = oneDay.map((day) => (day.date === "2026-11-30" ? { ...day, orders: 12 } : day));
    expect(rules({ orders: burst })).toEqual([]);
    const nineDays = steadyOrders.slice(-10).map((day) => ({ ...day, orders: 30 }));
    expect(rules({ orders: [...nineDays.slice(0, -1), LOW_DAY] })).toEqual([]);
    const newAccount = spendOn("2026-11-30", 800_000).slice(-12);
    expect(rules({ spend: newAccount })).toEqual([]);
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

  it("holds back order figures while Shopify is behind, but still says when a day has no orders", () => {
    const stalled = steadyOrders.filter((day) => day.date <= "2026-11-27");
    expect(rules({ orders: stalled, ordersThrough: "2026-11-26" })).toEqual(["revenue_drop"]);
    const partDay = ordersOn("2026-11-30", { orders: 4, revenuePaise: 800_000 });
    expect(rules({ orders: partDay, ordersThrough: "2026-11-29" })).toEqual([]);
  });

  it("ignores a stock count that is older than three days", () => {
    const old = { channel: "amazon", productId: "1", title: "Bed cover", daysCover: 2, observedOn: "2026-11-20" };
    expect(rules({ lowStock: [{ ...old, channel: "amazon" }] })).toEqual([]);
  });

  it("never judges a lead generation client on orders", () => {
    expect(rules({ sellsOnline: false, orders: steadyOrders.slice(0, -1) })).toEqual([]);
  });

  it("reports low stock under the limit, broken connections and high priority Actions", () => {
    const lowStock: AlertFacts["lowStock"] = [
      { channel: "amazon", productId: "1", title: "Bed cover", daysCover: 3.6, observedOn: "2026-11-30" },
      { channel: "amazon", productId: "2", title: "Blanket", daysCover: 7, observedOn: "2026-11-30" },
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

const MID_MONTH = "2026-12-16";
const goal = (over: Partial<GoalFact>): GoalFact => ({
  metric: "leads",
  month: "2026-12",
  target: 310,
  actual: 75,
  coverage: { elapsedDays: 15, totalDays: 31, startsLate: false, from: "2026-12-01", through: "2026-12-15" },
  ...over,
});
const goalAlerts = (goals: readonly GoalFact[], today = MID_MONTH) =>
  evaluateAlerts({ ...FACTS, today, spend: [], orders: [], goals }, DEFAULTS).filter(
    (alert) => alert.rule === "goal_off_track",
  );

describe("goals off track", () => {
  it("says where the month is heading, once per goal and month", () => {
    expect(goalAlerts([goal({})])).toEqual([
      {
        rule: "goal_off_track",
        subject: "2026-12:leads",
        title: "Leads heading 50% below the goal",
        detail: expect.stringMatching(
          /^Heading for 155 by the end of the month, against a goal of 310\. Data to 15 Dec/,
        ),
        path: "/goals?month=2026-12",
      },
    ]);
    expect(canRepeat("goal_off_track")).toBe(false);
    expect(canRepeat("spend_spike")).toBe(true);
  });

  it("reads a cost goal as a limit, and spend as a plan with two sides", () => {
    const cost = goal({ metric: "cost_per_lead", target: 50_000, actual: 75_000 });
    expect(goalAlerts([cost])[0]).toMatchObject({ title: "Cost per lead heading 50% above the goal" });
    expect(goalAlerts([goal({ metric: "cost_per_lead", target: 50_000, actual: 20_000 })])).toEqual([]);
    const spend = goalAlerts([goal({ metric: "spend", target: 31_000_000, actual: 7_500_000 })]);
    expect(spend[0]?.title).toBe("Spend heading 50% below the goal");
  });

  it("stays quiet when close to the goal, early in the month, on old data or without a result", () => {
    const coverage = goal({}).coverage;
    const quiet = [
      goal({ actual: 135 }),
      goal({ actual: 10, coverage: { ...coverage, elapsedDays: 6, through: "2026-12-14" } }),
      goal({ actual: null }),
      goal({ coverage: { ...coverage, startsLate: true } }),
    ];
    expect(goalAlerts(quiet)).toEqual([]);
    expect(goalAlerts([goal({})], "2026-12-17")).toHaveLength(1);
    expect(goalAlerts([goal({})], "2026-12-18")).toEqual([]);
  });
});

describe("dailySummary", () => {
  const facts: SummaryFacts = { ...FACTS, leads: [], toReview: 12, highPriority: 5, alertTitles: ["Ad spend up 60%"] };

  it("gives yesterday's orders and spend with their averages, then what waits", () => {
    const summary = dailySummary("Acme", facts);
    expect(summary.lines).toEqual([
      "Shopify: ₹20,000 from 10 orders, 14-day average ₹20,000.",
      "Ads: ₹4,000 spent on Meta and Google, 14-day average ₹4,000.",
      "Actions: 12 to review, 5 high priority.",
      "Alerts: Ad spend up 60%.",
    ]);
  });

  it("names the last order day when none came in, and leaves out an average it cannot know", () => {
    const quiet = dailySummary("Acme", { ...facts, orders: steadyOrders.slice(0, -3) });
    expect(quiet.lines[0]).toMatch(
      /^Shopify: no orders loaded for the day\. The last one is from .*27.*, 14-day average ₹/,
    );
    const partDay = dailySummary("Acme", { ...facts, ordersThrough: "2026-11-29" });
    expect(partDay.lines[0]).toMatch(/from 10 orders loaded so far, 14-day/);
    const young = dailySummary("Acme", { ...facts, orders: steadyOrders.slice(-3) });
    expect(young.lines[0]).toBe("Shopify: ₹20,000 from 10 orders.");
  });

  it("says when ad data is behind and leaves out what a client does not have", () => {
    expect(dailySummary("Acme", { ...facts, adsThrough: "2026-11-28" }).lines[1]).toMatch(/^Ads: data reaches .*28/);
    const lead = dailySummary("Acme", { ...facts, sellsOnline: false, adsThrough: null, toReview: 0, alertTitles: [] });
    expect(lead.lines).toEqual(["Actions: nothing to review.", "Alerts: none in the last day."]);
  });

  it("gives a lead generation client its leads and the goals that need a look", () => {
    const leads = days(42).map((date) => ({ date, leads: 6 }));
    const base = { ...facts, sellsOnline: false, adsThrough: null };
    expect(dailySummary("Acme", { ...base, leads }).lines[0]).toBe("Leads: 6, 14-day average 6.");
    expect(dailySummary("Acme", { ...base, leads: leads.slice(-2) }).lines[0]).toBe("Leads: 6.");
    expect(dailySummary("Acme", { ...base, leads: leads.slice(0, -2) }).lines[0]).toMatch(
      /^Leads: none loaded for the day\. The last one is from .*28.*, 14-day average 6\.$/,
    );
    const behind = dailySummary("Acme", { ...base, today: MID_MONTH, goals: [goal({})] });
    expect(behind.lines).toContain("Goals off track: leads.");
  });
});

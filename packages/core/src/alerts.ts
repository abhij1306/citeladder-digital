import { z } from "zod";
import { SALES_CHANNEL_NAMES, type ConnectionKind, type SalesChannel } from "./domain.ts";
import { LIMITS } from "./limits.ts";
import { formatInr } from "./money.ts";
import { addDays, formatLocalDate } from "./time.ts";

export const ALERT_RULES = [
  "connection_down",
  "spend_spike",
  "cost_per_order_rise",
  "revenue_drop",
  "ads_on_low_stock",
  "high_priority_action",
] as const;
export type AlertRule = (typeof ALERT_RULES)[number];

export type AlertThreshold = {
  readonly unit: "percent" | "days";
  readonly initial: number;
  readonly min: number;
  readonly max: number;
};

export type AlertRuleSpec = {
  readonly label: string;
  readonly description: string;
  readonly threshold: AlertThreshold | null;
  readonly needsOrders: boolean;
};

export const ALERT_RULE_SPECS: Readonly<Record<AlertRule, AlertRuleSpec>> = {
  connection_down: {
    label: "Connection needs attention",
    description: "A connected account or engine fails its hourly check.",
    threshold: null,
    needsOrders: false,
  },
  spend_spike: {
    label: "Ad spend jumps",
    description: "Meta and Google spend on the latest full day against the average of the 14 days before.",
    threshold: { unit: "percent", initial: 50, min: 10, max: 500 },
    needsOrders: false,
  },
  cost_per_order_rise: {
    label: "Ad cost per order rises",
    description: "Meta and Google spend per Shopify order over 7 days against the 28 days before.",
    threshold: { unit: "percent", initial: 30, min: 10, max: 500 },
    needsOrders: true,
  },
  revenue_drop: {
    label: "Shopify revenue drops",
    description: "Yesterday's Shopify revenue against the average of the 14 days before.",
    threshold: { unit: "percent", initial: 40, min: 10, max: 100 },
    needsOrders: true,
  },
  ads_on_low_stock: {
    label: "Ads run on low stock",
    description: "A marketplace product with ads on has fewer days of stock left than this.",
    threshold: { unit: "days", initial: 7, min: 1, max: 60 },
    needsOrders: true,
  },
  high_priority_action: {
    label: "New high priority Action",
    description: "A check or skill raises an Action marked high priority.",
    threshold: null,
    needsOrders: false,
  },
};

export type AlertSetting = { readonly enabled: boolean; readonly threshold: number | null };
export type AlertSettings = Readonly<Record<AlertRule, AlertSetting>>;

export function alertSettings(stored: readonly (AlertSetting & { readonly rule: AlertRule })[]): AlertSettings {
  const byRule = new Map(stored.map((row) => [row.rule, row]));
  const setting = (rule: AlertRule): AlertSetting => {
    const row = byRule.get(rule);
    const initial = ALERT_RULE_SPECS[rule].threshold?.initial ?? null;
    return row === undefined
      ? { enabled: true, threshold: initial }
      : { enabled: row.enabled, threshold: row.threshold ?? initial };
  };
  return {
    connection_down: setting("connection_down"),
    spend_spike: setting("spend_spike"),
    cost_per_order_rise: setting("cost_per_order_rise"),
    revenue_drop: setting("revenue_drop"),
    ads_on_low_stock: setting("ads_on_low_stock"),
    high_priority_action: setting("high_priority_action"),
  };
}

export type SpendDay = { readonly date: string; readonly spendPaise: number };
export type OrderDay = { readonly date: string; readonly orders: number; readonly revenuePaise: number };

export type AlertFacts = {
  readonly today: string;
  readonly sellsOnline: boolean;
  readonly adsThrough: string | null;
  readonly spend: readonly SpendDay[];
  readonly orders: readonly OrderDay[];
  readonly lowStock: readonly {
    readonly channel: SalesChannel;
    readonly productId: string;
    readonly title: string;
    readonly daysCover: number;
  }[];
  readonly brokenConnections: readonly {
    readonly id: string;
    readonly kind: ConnectionKind;
    readonly error: string | null;
  }[];
  readonly highPriorityActions: readonly { readonly id: string; readonly title: string }[];
};

export type AlertDraft = {
  readonly rule: AlertRule;
  readonly subject: string;
  readonly title: string;
  readonly detail: string;
  readonly path: string;
};

const CONNECTION_NAMES: Readonly<Record<ConnectionKind, string>> = {
  shopify: "Shopify",
  google_ads: "Google Ads",
  meta_ads: "Meta Ads",
  ga4: "Google Analytics 4",
  citeladder: "CiteLadder",
  listmonk: "Email engine",
  chatwoot: "Chatwoot inbox",
  twenty: "Contacts (Twenty)",
  n8n: "Flows (n8n)",
  postiz: "Social scheduler",
  whatsapp: "WhatsApp Business",
  flipkart_seller: "Flipkart Seller",
  report_upload: "Portal reports",
  amazon_sp: "Amazon Seller Central",
  amazon_ads: "Amazon Ads",
};

type Window = { readonly days: number; readonly through: string };

function inWindow<T extends { readonly date: string }>(rows: readonly T[], window: Window): readonly T[] {
  const from = addDays(window.through, 1 - window.days);
  return rows.filter((row) => row.date >= from && row.date <= window.through);
}

function total(values: readonly number[]): number {
  return values.reduce((sum, value) => sum + value, 0);
}

function percentChange(now: number, before: number): number {
  return Math.round((now / before - 1) * 100);
}

function freshAdDay(facts: AlertFacts): string | null {
  const yesterday = addDays(facts.today, -1);
  if (facts.adsThrough === null) return null;
  const through = facts.adsThrough < yesterday ? facts.adsThrough : yesterday;
  return through >= addDays(facts.today, -LIMITS.alertAdDataMaxAgeDays) ? through : null;
}

function spendSpike(facts: AlertFacts, threshold: number): AlertDraft[] {
  const through = freshAdDay(facts);
  if (through === null) return [];
  const before = inWindow(facts.spend, { days: 14, through: addDays(through, -1) });
  const latest = total(inWindow(facts.spend, { days: 1, through }).map((day) => day.spendPaise));
  const average = Math.round(total(before.map((day) => day.spendPaise)) / 14);
  if (before.length < LIMITS.alertSpendHistoryDays || average < LIMITS.alertMinDailySpendPaise) return [];
  const change = percentChange(latest, average);
  if (change < threshold) return [];
  return [
    {
      rule: "spend_spike",
      subject: "ads",
      title: `Ad spend up ${change}%`,
      detail: `${formatInr(latest)} on ${formatLocalDate(through)}, against a 14-day average of ${formatInr(average)}.`,
      path: "/campaigns?period=7d",
    },
  ];
}

function costPerOrderRise(facts: AlertFacts, threshold: number): AlertDraft[] {
  const through = freshAdDay(facts);
  if (through === null) return [];
  const recent = { days: 7, through };
  const earlier = { days: 28, through: addDays(through, -7) };
  const spendDays = inWindow(facts.spend, earlier);
  const orders = (window: Window) => total(inWindow(facts.orders, window).map((day) => day.orders));
  const spend = (window: Window) => total(inWindow(facts.spend, window).map((day) => day.spendPaise));
  const [ordersNow, ordersBefore] = [orders(recent), orders(earlier)];
  if (spendDays.length < LIMITS.alertSpendHistoryDays * 2) return [];
  if (spend(earlier) < LIMITS.alertMinDailySpendPaise * 28) return [];
  if (ordersNow < LIMITS.alertMinWeeklyOrders || ordersBefore < LIMITS.alertMinWeeklyOrders * 4) return [];
  const [now, before] = [spend(recent) / ordersNow, spend(earlier) / ordersBefore];
  const change = percentChange(now, before);
  if (change < threshold) return [];
  return [
    {
      rule: "cost_per_order_rise",
      subject: "ads",
      title: `Ad cost per order up ${change}%`,
      detail: `${formatInr(Math.round(now))} per Shopify order over 7 days to ${formatLocalDate(through)}, against ${formatInr(Math.round(before))} in the 28 days before.`,
      path: "/revenue?period=7d",
    },
  ];
}

function revenueDrop(facts: AlertFacts, threshold: number): AlertDraft[] {
  const yesterday = addDays(facts.today, -1);
  const before = inWindow(facts.orders, { days: 14, through: addDays(yesterday, -1) });
  const latest = inWindow(facts.orders, { days: 1, through: yesterday })[0];
  if (total(before.map((day) => day.orders)) < LIMITS.alertMinDailyOrders * 14) return [];
  const average = Math.round(total(before.map((day) => day.revenuePaise)) / 14);
  if (average === 0) return [];
  const revenue = latest?.revenuePaise ?? 0;
  const drop = -percentChange(revenue, average);
  if (drop < threshold) return [];
  const none = latest === undefined || latest.orders === 0;
  return [
    {
      rule: "revenue_drop",
      subject: "shopify",
      title: none ? "No Shopify orders yesterday" : `Shopify revenue down ${drop}%`,
      detail: none
        ? `The 14-day average is ${formatInr(average)} a day. Orders may have stopped, or the Shopify sync may have.`
        : `${formatInr(revenue)} on ${formatLocalDate(yesterday)}, against a 14-day average of ${formatInr(average)}.`,
      path: "/revenue?period=7d",
    },
  ];
}

function adsOnLowStock(facts: AlertFacts, threshold: number): AlertDraft[] {
  return facts.lowStock
    .filter((row) => row.daysCover < threshold)
    .slice(0, LIMITS.alertsPerRule)
    .map((row) => ({
      rule: "ads_on_low_stock",
      subject: `${row.channel}:${row.productId}`,
      title: `Ads run on low stock: ${row.title}`,
      detail: `About ${Math.floor(row.daysCover)} days of stock left on ${SALES_CHANNEL_NAMES[row.channel]} at the last 14 days' pace.`,
      path: "/marketplaces?period=7d",
    }));
}

function brokenConnections(facts: AlertFacts): AlertDraft[] {
  return facts.brokenConnections.slice(0, LIMITS.alertsPerRule).map((row) => ({
    rule: "connection_down",
    subject: row.id,
    title: `${CONNECTION_NAMES[row.kind]} needs attention`,
    detail: row.error ?? "The last check failed.",
    path: "/settings",
  }));
}

function highPriorityActions(facts: AlertFacts): AlertDraft[] {
  return facts.highPriorityActions.slice(0, LIMITS.alertsPerRule).map((row) => ({
    rule: "high_priority_action",
    subject: row.id,
    title: row.title,
    detail: "High priority, waiting for review.",
    path: `/actions/${row.id}`,
  }));
}

function draftsFor(rule: AlertRule, facts: AlertFacts, threshold: number): AlertDraft[] {
  switch (rule) {
    case "connection_down":
      return brokenConnections(facts);
    case "spend_spike":
      return spendSpike(facts, threshold);
    case "cost_per_order_rise":
      return costPerOrderRise(facts, threshold);
    case "revenue_drop":
      return revenueDrop(facts, threshold);
    case "ads_on_low_stock":
      return adsOnLowStock(facts, threshold);
    case "high_priority_action":
      return highPriorityActions(facts);
    default: {
      const unreachable: never = rule;
      return unreachable;
    }
  }
}

export function evaluateAlerts(facts: AlertFacts, settings: AlertSettings): AlertDraft[] {
  return ALERT_RULES.filter(
    (rule) => settings[rule].enabled && (facts.sellsOnline || !ALERT_RULE_SPECS[rule].needsOrders),
  ).flatMap((rule) => draftsFor(rule, facts, settings[rule].threshold ?? 0));
}

export const TEAM_MESSAGE_KINDS = ["alert", "daily_summary", "test"] as const;
export type TeamMessageKind = (typeof TEAM_MESSAGE_KINDS)[number];

export const teamMessageSchema = z.object({
  title: z.string().min(1),
  lines: z.array(z.string().min(1)).min(1).max(LIMITS.teamMessageLines),
  path: z.string().startsWith("/"),
});
export type TeamMessage = z.infer<typeof teamMessageSchema>;

export function alertMessage(clientName: string, alerts: readonly AlertDraft[]): TeamMessage | null {
  const [only, ...more] = alerts;
  if (only === undefined) return null;
  const shown = alerts.slice(0, LIMITS.teamMessageLines - 1).map((alert) => `${alert.title}. ${alert.detail}`);
  const hidden = alerts.length - shown.length;
  return {
    title: more.length === 0 ? `${clientName}: ${only.title}` : `${clientName}: ${alerts.length} alerts`,
    lines: hidden === 0 ? shown : [...shown, `And ${hidden} more in the Console.`],
    path: more.length === 0 ? only.path : "/alerts",
  };
}

export type SummaryFacts = Pick<AlertFacts, "today" | "sellsOnline" | "adsThrough" | "spend" | "orders"> & {
  readonly toReview: number;
  readonly highPriority: number;
  readonly alertTitles: readonly string[];
};

function revenueLine(facts: SummaryFacts, yesterday: string): string[] {
  if (!facts.sellsOnline || facts.orders.length === 0) return [];
  const day = inWindow(facts.orders, { days: 1, through: yesterday })[0];
  const before = inWindow(facts.orders, { days: 14, through: addDays(yesterday, -1) });
  const average = Math.round(total(before.map((row) => row.revenuePaise)) / 14);
  const orders = day?.orders ?? 0;
  return [
    `Shopify: ${formatInr(day?.revenuePaise ?? 0)} from ${orders === 1 ? "1 order" : `${orders} orders`}, 14-day average ${formatInr(average)}.`,
  ];
}

function spendLine(facts: SummaryFacts, yesterday: string): string[] {
  if (facts.adsThrough === null) return [];
  if (facts.adsThrough < yesterday) return [`Ads: data reaches ${formatLocalDate(facts.adsThrough)}.`];
  const spent = total(inWindow(facts.spend, { days: 1, through: yesterday }).map((day) => day.spendPaise));
  const before = inWindow(facts.spend, { days: 14, through: addDays(yesterday, -1) });
  const average = Math.round(total(before.map((day) => day.spendPaise)) / 14);
  return [`Ads: ${formatInr(spent)} spent on Meta and Google, 14-day average ${formatInr(average)}.`];
}

export function dailySummary(clientName: string, facts: SummaryFacts): TeamMessage {
  const yesterday = addDays(facts.today, -1);
  const review =
    facts.toReview === 0
      ? "Actions: nothing to review."
      : `Actions: ${facts.toReview} to review, ${facts.highPriority} high priority.`;
  const alerts =
    facts.alertTitles.length === 0
      ? "Alerts: none in the last day."
      : `Alerts: ${facts.alertTitles.slice(0, LIMITS.summaryAlertTitles).join("; ")}.`;
  return {
    title: `${clientName}: ${formatLocalDate(yesterday)}`,
    lines: [...revenueLine(facts, yesterday), ...spendLine(facts, yesterday), review, alerts],
    path: "/",
  };
}

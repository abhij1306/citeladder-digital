import {
  addDays,
  display,
  formatInrCell,
  localDate,
  localDateSchema,
  monthSchema,
  periodRange,
  type Display,
  type PeriodRange,
  type Platform,
} from "@citeladder/core";
import { campaignEditorUrl } from "@citeladder/adapters/listmonk";
import { postEditorUrl } from "@citeladder/adapters/postiz";
import type { CalendarEntry, CampaignBoard, CampaignSummary } from "@citeladder/db";
import type { ChannelTab } from "./campaign-tabs";

const PLATFORM_LOOK: Readonly<Record<Platform, { readonly tab: ChannelTab; readonly label: string }>> = {
  meta: { tab: "ads", label: "Meta ads" },
  google: { tab: "ads", label: "Google Ads" },
  email: { tab: "email", label: "Email" },
  whatsapp: { tab: "whatsapp", label: "WhatsApp" },
  social: { tab: "social", label: "Social" },
};

export type StatusTone = "positive" | "info" | "warning" | "negative" | "neutral";
export type StatusLook = { readonly tone: StatusTone; readonly word: string };

const STATUS_LOOK = new Map<string, StatusLook>([
  ["live", { tone: "positive", word: "Live" }],
  ["scheduled", { tone: "info", word: "Scheduled" }],
  ["paused", { tone: "warning", word: "Paused" }],
  ["draft", { tone: "neutral", word: "Draft" }],
  ["ended", { tone: "neutral", word: "Ended" }],
  ["template_pending", { tone: "info", word: "Template pending" }],
  ["template_rejected", { tone: "negative", word: "Template rejected" }],
]);

export function statusLook(status: string): StatusLook {
  const words = status.replaceAll("_", " ").trim();
  return STATUS_LOOK.get(status) ?? { tone: "neutral", word: `${words.charAt(0).toUpperCase()}${words.slice(1)}` };
}

export type EngineLinks = {
  readonly listmonk: string | null;
  readonly listmonkWrites: boolean;
  readonly postiz: string | null;
};

export type EmailVerb = "schedule" | "pause" | "test";

const VERB_STATUS: ReadonlyMap<EmailVerb, string | null> = new Map([
  ["schedule", "draft"],
  ["pause", "live"],
  ["test", null],
]);

function emailVerbs(status: string): EmailVerb[] {
  return [...VERB_STATUS].flatMap(([verb, needs]) => (needs === null || needs === status ? [verb] : []));
}

export type RowMenu =
  | { readonly kind: "none" }
  | {
      readonly kind: "email";
      readonly connected: boolean;
      readonly verbs: readonly EmailVerb[];
      readonly editor: string | null;
    }
  | { readonly kind: "link"; readonly label: string; readonly href: string };

export type CampaignView = {
  readonly key: string;
  readonly ref: string;
  readonly tab: ChannelTab;
  readonly name: string;
  readonly channel: string;
  readonly status: StatusLook;
  readonly audience: Display;
  readonly spend: Display;
  readonly clicks: Display;
  readonly orders: Display;
  readonly revenue: Display;
  readonly menu: RowMenu;
};

export type CalendarItemView = {
  readonly key: string;
  readonly tab: ChannelTab;
  readonly channel: string;
  readonly title: string;
  readonly href: string | null;
};
export type CalendarDayView = {
  readonly date: string;
  readonly label: string;
  readonly items: readonly CalendarItemView[];
};

export type Window = { readonly range: PeriodRange; readonly label: string };

const count = new Intl.NumberFormat("en-IN");
const formatCount = (value: number) => count.format(value);
const NUMERIC_ID = /^\d+$/;

function rowMenu(campaign: CampaignSummary, links: EngineLinks): RowMenu {
  switch (campaign.platform) {
    case "email":
      return {
        kind: "email",
        connected: links.listmonkWrites,
        verbs: emailVerbs(campaign.status),
        editor:
          links.listmonk !== null && NUMERIC_ID.test(campaign.campaignId)
            ? campaignEditorUrl(links.listmonk, campaign.campaignId)
            : null,
      };
    case "social":
      return links.postiz === null ? { kind: "none" } : { kind: "link", label: "Open in Postiz", href: links.postiz };
    case "meta":
    case "google":
    case "whatsapp":
      return { kind: "none" };
    default: {
      const unreachable: never = campaign.platform;
      return unreachable;
    }
  }
}

function spendDisplay(campaign: CampaignSummary): Display {
  const noSpendSource = campaign.platform === "email" || campaign.platform === "social";
  return display(campaign.spendPaise, {
    format: formatInrCell,
    whenNull: noSpendSource ? "not_applicable" : "not_measured",
  });
}

export function campaignViews(campaigns: readonly CampaignSummary[], links: EngineLinks): CampaignView[] {
  return campaigns.map((campaign) => {
    const look = PLATFORM_LOOK[campaign.platform];
    const ref = `${campaign.platform}:${campaign.campaignId}`;
    return {
      key: ref,
      ref,
      tab: look.tab,
      name: campaign.name,
      channel: look.label,
      status: statusLook(campaign.status),
      audience: display(campaign.audience, { format: (value) => value, whenNull: "not_set" }),
      spend: spendDisplay(campaign),
      clicks: display(campaign.clicks, { format: formatCount, whenNull: "not_measured" }),
      orders: display(campaign.orders, { format: formatCount, whenNull: "not_measured" }),
      revenue: display(campaign.revenuePaise, { format: formatInrCell, whenNull: "not_measured" }),
      menu: rowMenu(campaign, links),
    };
  });
}

const dayLabel = new Intl.DateTimeFormat("en-IN", { timeZone: "UTC", weekday: "short", day: "numeric" });
const dayMonth = new Intl.DateTimeFormat("en-IN", { timeZone: "UTC", day: "numeric", month: "short" });
const dayMonthYear = new Intl.DateTimeFormat("en-IN", {
  timeZone: "UTC",
  day: "numeric",
  month: "short",
  year: "numeric",
});

function utcDay(date: string): Date {
  return new Date(`${date}T00:00:00Z`);
}

function calendarItem(entry: CalendarEntry, links: EngineLinks): CalendarItemView {
  const look = PLATFORM_LOOK[entry.platform];
  const postTitle =
    entry.postChannel === null
      ? "Post"
      : `${entry.postChannel.charAt(0).toUpperCase()}${entry.postChannel.slice(1)} post`;
  const isPost = entry.postChannel !== null;
  return {
    key: `${entry.platform}:${entry.ref}:${entry.scheduledAt.toISOString()}`,
    tab: look.tab,
    channel: look.label,
    title: entry.title ?? postTitle,
    href: isPost && links.postiz !== null ? postEditorUrl(links.postiz, entry.ref) : null,
  };
}

export function calendarDays(
  entries: readonly CalendarEntry[],
  scope: { readonly week: PeriodRange; readonly timeZone: string; readonly links: EngineLinks },
): CalendarDayView[] {
  return Array.from({ length: 7 }, (_, index) => {
    const date = addDays(scope.week.from, index);
    return {
      date,
      label: dayLabel.format(utcDay(date)),
      items: entries
        .filter((entry) => localDate(entry.scheduledAt, scope.timeZone) === date)
        .map((entry) => calendarItem(entry, scope.links)),
    };
  });
}

export function rangeLabel(range: Readonly<Pick<PeriodRange, "from" | "to">>): string {
  const from = utcDay(range.from);
  const to = utcDay(range.to);
  const sameMonth = from.getUTCMonth() === to.getUTCMonth() && from.getUTCFullYear() === to.getUTCFullYear();
  const end = dayMonthYear.format(to);
  if (range.from === range.to) return end;
  return sameMonth ? `${from.getUTCDate()}–${end}` : `${dayMonth.format(from)} – ${end}`;
}

export function weekWindow(
  requested: string | undefined,
  scope: { readonly today: string; readonly timeZone: string },
): Window {
  const parsed = localDateSchema.safeParse(requested);
  const anchor = parsed.success ? parsed.data : scope.today;
  const monday = addDays(anchor, -((utcDay(anchor).getUTCDay() + 6) % 7));
  const range = periodRange({ kind: "days", days: 7, through: addDays(monday, 6) }, scope.timeZone);
  return { range, label: rangeLabel(range) };
}

export function monthWindow(
  requested: string | undefined,
  scope: { readonly today: string; readonly timeZone: string },
): Window {
  const parsed = monthSchema.safeParse(requested);
  const month = parsed.success ? parsed.data : addDays(`${scope.today.slice(0, 7)}-01`, -1).slice(0, 7);
  const range = periodRange({ kind: "month", month }, scope.timeZone);
  return { range, label: rangeLabel(range) };
}

export type BoardView = {
  readonly campaigns: readonly CampaignView[];
  readonly days: readonly CalendarDayView[];
};

export function boardView(
  board: CampaignBoard,
  scope: { readonly week: PeriodRange; readonly timeZone: string; readonly links: EngineLinks },
): BoardView {
  return { campaigns: campaignViews(board.campaigns, scope.links), days: calendarDays(board.calendar, scope) };
}

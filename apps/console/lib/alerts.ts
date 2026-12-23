import {
  ALERT_RULE_SPECS,
  ALERT_RULES,
  type AlertRule,
  type AlertThreshold,
  type TeamMessage,
  type TeamMessageState,
} from "@citeladder/core";
import type { AlertBoard, AlertRecipientRow, LastTeamMessage } from "@citeladder/db";
import type { BadgeTone } from "@citeladder/ui";
import { ALERT_CHANNEL_NAMES } from "./alert-words";
import { shortDateTime } from "./settings";

export type AlertView = {
  readonly id: string;
  readonly title: string;
  readonly detail: string;
  readonly href: string;
  readonly rule: string;
  readonly raised: string;
};

export type AlertRuleView = {
  readonly rule: AlertRule;
  readonly label: string;
  readonly description: string;
  readonly enabled: boolean;
  readonly limit: { readonly value: number; readonly range: AlertThreshold } | null;
};

export type RecipientView = {
  readonly id: string;
  readonly address: string;
  readonly channel: string;
  readonly alerts: boolean;
  readonly dailySummary: boolean;
  readonly last: {
    readonly word: string;
    readonly tone: BadgeTone;
    readonly when: string;
    readonly note: string | null;
  } | null;
};

export type AlertsView = {
  readonly recent: readonly AlertView[];
  readonly rules: readonly AlertRuleView[];
  readonly recipients: readonly RecipientView[];
};

export type AlertsClient = { readonly id: string; readonly timeZone: string; readonly sellsOnline: boolean };

const STATES: Readonly<Record<TeamMessageState, { readonly word: string; readonly tone: BadgeTone }>> = {
  queued: { word: "Waiting", tone: "neutral" },
  sending: { word: "Sending", tone: "neutral" },
  sent: { word: "Sent", tone: "positive" },
  failed: { word: "Not sent", tone: "negative" },
};

function shownAddress(row: AlertRecipientRow): string {
  return row.channel === "whatsapp" ? `+${row.address}` : row.address;
}

function lastMessage(last: LastTeamMessage, timeZone: string): RecipientView["last"] {
  return { ...STATES[last.state], when: shortDateTime(last.updatedAt, timeZone), note: last.error };
}

export function alertsView(board: AlertBoard, client: AlertsClient): AlertsView {
  return {
    recent: board.recent.map((row) => ({
      id: row.id,
      title: row.title,
      detail: row.detail,
      href: `/c/${client.id}${row.path}`,
      rule: ALERT_RULE_SPECS[row.rule].label,
      raised: shortDateTime(row.createdAt, client.timeZone),
    })),
    rules: ALERT_RULES.filter((rule) => client.sellsOnline || !ALERT_RULE_SPECS[rule].needsOrders).map((rule) => {
      const { label, description, threshold } = ALERT_RULE_SPECS[rule];
      const setting = board.settings[rule];
      return {
        rule,
        label,
        description,
        enabled: setting.enabled,
        limit: threshold === null ? null : { value: setting.threshold ?? threshold.initial, range: threshold },
      };
    }),
    recipients: board.recipients.map((row) => ({
      id: row.id,
      address: shownAddress(row),
      channel: ALERT_CHANNEL_NAMES[row.channel],
      alerts: row.alerts,
      dailySummary: row.dailySummary,
      last: row.last === null ? null : lastMessage(row.last, client.timeZone),
    })),
  };
}

export function testMessage(clientName: string): TeamMessage {
  return {
    title: `${clientName}: test message`,
    lines: ["This is a test. Alerts and the daily summary will arrive here."],
    path: "/alerts",
  };
}

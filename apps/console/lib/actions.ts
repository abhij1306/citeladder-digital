import {
  CHECK_NAMES,
  display,
  formatInr,
  LIMITS,
  SALES_CHANNEL_NAMES,
  type ActionStatus,
  type Display,
  type Evidence,
  type ImpactKind,
  type Measurement,
  type Priority,
  type Proposal,
  PAGE_CHECK_EVIDENCE,
  TOO_FEW_VISITS,
} from "@citeladder/core";
import {
  canMarkDone,
  hasExecutionInput,
  type ActionBoard,
  type ActionDetail,
  type ActionListRow,
  type ActionTimelineEvent,
  type CampaignInfo,
} from "@citeladder/db";
import type { BadgeTone } from "@citeladder/ui";
import { z } from "zod";
import { formatCount } from "./insights";

export type Look = { readonly tone: BadgeTone; readonly word: string };

type Raiser = {
  readonly checkKey: keyof typeof CHECK_NAMES;
  readonly skillTitle: string | null;
  readonly fromAdDraft: boolean;
  readonly fromPageCheck: boolean;
};

export const AD_DRAFT_RAISER = "Ad draft";
const PAGE_CHECK_RAISER = "Page check";

function marketerSource(raiser: Raiser): string | null {
  if (raiser.fromAdDraft) return AD_DRAFT_RAISER;
  return raiser.fromPageCheck ? PAGE_CHECK_RAISER : null;
}

export function raiserLabel(raiser: Raiser): string {
  const source = marketerSource(raiser);
  if (source !== null) return source;
  return raiser.skillTitle === null ? CHECK_NAMES[raiser.checkKey] : `${raiser.skillTitle} skill`;
}

export function raiserPhrase(raiser: Raiser): string {
  const source = marketerSource(raiser);
  if (source !== null) return source;
  return raiser.skillTitle === null ? `${CHECK_NAMES[raiser.checkKey]} check` : `${raiser.skillTitle} skill`;
}

export function findingLabel(raiser: Raiser): string {
  return marketerSource(raiser) === null ? "AI finding" : "Sent for approval";
}

function createdTitle(raiser: Raiser): string {
  if (raiser.fromAdDraft) return "Sent for approval from an ad draft";
  return raiser.fromPageCheck ? "Sent for approval from a page check" : `Raised by the ${raiserPhrase(raiser)}`;
}

export const PRIORITY_LOOK: Readonly<Record<Priority, Look>> = {
  high: { tone: "negative", word: "High" },
  medium: { tone: "warning", word: "Medium" },
  low: { tone: "neutral", word: "Low" },
};

export const STATUS_LOOK: Readonly<Record<ActionStatus, Look>> = {
  to_review: { tone: "neutral", word: "To review" },
  approved: { tone: "info", word: "Approved" },
  executing: { tone: "info", word: "Applying" },
  measuring: { tone: "info", word: "Measuring" },
  verified: { tone: "positive", word: "Verified" },
  no_effect: { tone: "neutral", word: "No effect" },
  declined: { tone: "neutral", word: "Declined" },
  failed: { tone: "negative", word: "Failed" },
};

export const TAB_KEYS = ["review", "measuring", "verified", "declined", "ended"] as const;
export type TabKey = (typeof TAB_KEYS)[number];

const TABS: Readonly<Record<TabKey, { readonly label: string; readonly statuses: readonly ActionStatus[] }>> = {
  review: { label: "To review", statuses: ["to_review"] },
  measuring: { label: "Approved, measuring", statuses: ["approved", "executing", "measuring"] },
  verified: { label: "Verified", statuses: ["verified"] },
  declined: { label: "Declined", statuses: ["declined"] },
  ended: { label: "No effect or failed", statuses: ["no_effect", "failed"] },
};

const IMPACT_WORDS: Readonly<Record<Exclude<ImpactKind, "revenue">, string>> = {
  protects_spend: "Protects spend",
  eligibility: "Eligibility",
  visibility: "Visibility",
  conversion: "Conversion",
  measurement: "Measurement",
};

export function impactOf(row: { readonly impactPaise: number | null; readonly impactKind: ImpactKind }): Display {
  if (row.impactPaise !== null) return { kind: "shown", text: `+${formatInr(row.impactPaise)}` };
  if (row.impactKind === "revenue") return { kind: "absent", reason: "not_measured" };
  return { kind: "shown", text: IMPACT_WORDS[row.impactKind] };
}

export function formatWhen(instant: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-IN", {
    timeZone,
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZoneName: "short",
  }).formatToParts(instant);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((entry) => entry.type === type)?.value ?? "";
  return `${part("day")} ${part("month")}, ${part("hour")}:${part("minute")} ${part("timeZoneName")}`;
}

export type ActionRowView = {
  readonly id: string;
  readonly title: string;
  readonly check: string;
  readonly priority: Look;
  readonly status: Look;
  readonly impact: Display;
  readonly evidence: string;
};

export type TabView = {
  readonly key: TabKey;
  readonly label: string;
  readonly count: number;
  readonly rows: readonly ActionRowView[];
};
export type KpiView = { readonly label: string; readonly value: Display; readonly hint: string };

export type BoardView = {
  readonly tabs: readonly TabView[];
  readonly kpis: readonly KpiView[];
  readonly meta: string | undefined;
  readonly empty: boolean;
};

function rowView(row: ActionListRow): ActionRowView {
  return {
    id: row.id,
    title: row.title,
    check: raiserLabel(row),
    priority: PRIORITY_LOOK[row.priority],
    status: STATUS_LOOK[row.status],
    impact: impactOf(row),
    evidence: row.finding,
  };
}

function boardKpis(board: ActionBoard, open: readonly ActionListRow[]): KpiView[] {
  const byPriority = (["high", "medium", "low"] as const)
    .map((priority) => `${formatCount(open.filter((row) => row.priority === priority).length)} ${priority}`)
    .join(", ");
  const estimated = open.flatMap((row) => (row.impactPaise === null ? [] : [row.impactPaise]));
  const reviewed = board.decided.approved + board.decided.declined;
  return [
    {
      label: "Open Actions",
      value: { kind: "shown", text: formatCount(board.counts.to_review ?? 0) },
      hint: `${byPriority}.`,
    },
    {
      label: "Estimated impact",
      value:
        estimated.length === 0
          ? { kind: "absent", reason: "not_measured" }
          : impactOf({ impactPaise: estimated.reduce((sum, paise) => sum + paise, 0), impactKind: "revenue" }),
      hint: `Per month, if all approved. ${formatCount(estimated.length)} of ${formatCount(open.length)} open Actions have an estimate.`,
    },
    {
      label: "Accepted last 30 days",
      value: display(reviewed === 0 ? null : board.decided.approved / reviewed, {
        format: (share) => `${Math.round(share * 100)}%`,
        whenNull: "not_measured",
      }),
      hint: `${formatCount(board.decided.approved)} of ${formatCount(reviewed)} reviewed in the last 30 days were approved.`,
    },
    {
      label: "Verified gain",
      value:
        board.verified.count === 0
          ? { kind: "absent", reason: "not_measured" }
          : impactOf({ impactPaise: board.verified.gainPaise, impactKind: "revenue" }),
      hint: `Revenue or margin gained by ${formatCount(board.verified.count)} Actions verified in the last 30 days, measured after approval.`,
    },
  ];
}

export function boardView(board: ActionBoard, timeZone: string): BoardView {
  const tabs = TAB_KEYS.map((key) => ({
    key,
    label: TABS[key].label,
    count: TABS[key].statuses.reduce((sum, status) => sum + (board.counts[status] ?? 0), 0),
    rows: board.rows.filter((row) => TABS[key].statuses.includes(row.status)).map(rowView),
  })).filter((tab) => tab.key !== "ended" || tab.count > 0);
  const lastRun = board.lastRunAt === null ? undefined : `Last run ${formatWhen(board.lastRunAt, timeZone)}`;
  const checks = `${formatCount(board.checks)} checks`;
  return {
    tabs,
    kpis: boardKpis(
      board,
      board.rows.filter((row) => row.status === "to_review"),
    ),
    meta: lastRun === undefined ? undefined : `${lastRun} · ${checks}`,
    empty: tabs.every((tab) => tab.count === 0),
  };
}

export function tabFrom(value: string | undefined): TabKey {
  return TAB_KEYS.find((key) => key === value) ?? "review";
}

export type Row = { readonly label: string; readonly value: Display };

const shown = (text: string): Display => ({ kind: "shown", text });

function campaignLabel(ref: string, campaigns: ReadonlyMap<string, CampaignInfo>): string {
  return campaigns.get(ref)?.name ?? ref;
}

function dailyChange(info: CampaignInfo | undefined, deltaPaise: number): Display {
  const sign = deltaPaise < 0 ? "−" : "+";
  const delta = `${sign}${formatInr(Math.abs(deltaPaise))} a day`;
  const budget = info?.dailyBudgetPaise ?? null;
  if (budget === null) return shown(delta);
  return shown(`${formatInr(budget)} → ${formatInr(budget + deltaPaise)} a day`);
}

function budgetRows(
  proposal: Extract<Proposal, { type: "budget_shift" }>,
  campaigns: ReadonlyMap<string, CampaignInfo>,
) {
  const daily = Math.round(proposal.amount_paise_month / LIMITS.budgetShiftDaysPerMonth);
  return [
    { label: "Moves", value: shown(`${formatInr(proposal.amount_paise_month)} a month`) },
    { label: campaignLabel(proposal.from, campaigns), value: dailyChange(campaigns.get(proposal.from), -daily) },
    { label: campaignLabel(proposal.to, campaigns), value: dailyChange(campaigns.get(proposal.to), daily) },
  ];
}

function productRows(proposal: Extract<Proposal, { type: "fix_listing" | "fix_price" }>): Row[] {
  const product = { label: "Product", value: shown(proposal.product_id) };
  return proposal.channel === undefined
    ? [product]
    : [product, { label: "Channel", value: shown(SALES_CHANNEL_NAMES[proposal.channel]) }];
}

function adsWord(count: number): string {
  return `${formatCount(count)} ${count === 1 ? "ad" : "ads"}`;
}

function launchRows(
  proposal: Extract<Proposal, { type: "launch_ads" }>,
  campaigns: ReadonlyMap<string, CampaignInfo>,
): Row[] {
  const total = proposal.ad_sets.reduce((sum, adSet) => sum + adSet.items.length, 0);
  return [
    { label: "Ads", value: shown(`${adsWord(total)}, created paused, then activated`) },
    ...proposal.ad_sets.map((adSet) => ({
      label: campaignLabel(adSet.campaign, campaigns),
      value: shown(`${adSet.name ?? adSet.ad_set.replace(/^meta:/, "Ad set ")} · ${adsWord(adSet.items.length)}`),
    })),
  ];
}

function changeRows(proposal: Proposal, campaigns: ReadonlyMap<string, CampaignInfo>): Row[] {
  switch (proposal.type) {
    case "budget_shift":
      return budgetRows(proposal, campaigns);
    case "pause_ads":
      return proposal.targets.map((ref) => ({ label: campaignLabel(ref, campaigns), value: shown("Pause") }));
    case "resume_ads":
      return proposal.targets.map((ref) => ({ label: campaignLabel(ref, campaigns), value: shown("Resume") }));
    case "fix_listing":
      return [...productRows(proposal), { label: "Fix", value: shown(proposal.fields.join(", ")) }];
    case "fix_price":
      return [
        ...productRows(proposal),
        { label: "Price", value: shown(`${formatInr(proposal.current_paise)} → ${formatInr(proposal.target_paise)}`) },
      ];
    case "bid_change":
      return [
        {
          label: campaignLabel(proposal.target, campaigns),
          value: shown(`${proposal.change_pct > 0 ? "+" : "−"}${Math.abs(proposal.change_pct)}% bids`),
        },
      ];
    case "add_negative":
      return [
        { label: campaignLabel(proposal.campaign, campaigns), value: shown("Add negative keywords") },
        { label: "Terms", value: shown(proposal.terms.join(", ")) },
      ];
    case "retire_creative":
      return [{ label: "Creative", value: shown(`${proposal.creative_id}, retire`) }];
    case "create_flow":
      return [
        { label: "Segment", value: shown(proposal.segment_id) },
        { label: "Flow template", value: shown(proposal.template) },
      ];
    case "segment_campaign":
      return [
        { label: "Segment", value: shown(proposal.segment_id) },
        { label: "Send with", value: shown(proposal.executor === "listmonk" ? "Email" : "WhatsApp") },
      ];
    case "copy_change":
      return [
        { label: "Where", value: shown(proposal.target) },
        { label: "Proposed", value: shown(proposal.proposed) },
      ];
    case "content_brief":
      return [{ label: "Topic", value: shown(proposal.topic) }];
    case "launch_ads":
      return launchRows(proposal, campaigns);
    case "creative_brief":
    case "investigate":
    case "test_plan":
      return [];
    default: {
      const unreachable: never = proposal;
      return unreachable;
    }
  }
}

export function briefOf(proposal: Proposal): string | undefined {
  return "brief" in proposal ? proposal.brief : undefined;
}

const CONFIDENCE_WORDS = { high: "High", medium: "Medium", low: "Low" } as const;

export function proposedRows(detail: ActionDetail): Row[] {
  return [
    ...changeRows(detail.proposal, detail.campaigns),
    {
      label: "Estimated gain",
      value: display(detail.impactPaise, {
        format: (paise) => `+${formatInr(paise)} a month`,
        whenNull: "not_measured",
      }),
    },
    { label: "Confidence", value: shown(CONFIDENCE_WORDS[detail.confidence]) },
  ];
}

const ACRONYMS: ReadonlySet<string> = new Set(["cpa", "ctr", "roas", "utm"]);
const MONEY_KEY = /(^|_)paise(_|$)/;

export function humanize(key: string): string {
  const words = key
    .split("_")
    .filter((word) => word !== "paise" && word !== "")
    .map((word) => (ACRONYMS.has(word) ? word.toUpperCase() : word));
  const text = words.join(" ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function guardrailText(guardrail: NonNullable<Measurement["guardrail"]>): string {
  const value = MONEY_KEY.test(guardrail.metric) ? formatInr(guardrail.value) : String(guardrail.value);
  const where = guardrail.campaign === undefined ? "" : ` on ${guardrail.campaign}`;
  return `Revert if ${humanize(guardrail.metric)}${where} ${guardrail.op} ${value}`;
}

export function measureRows(measurement: Measurement): Row[] {
  return [
    { label: "Window", value: shown(`${measurement.window_days} days after the change`) },
    { label: "Metric", value: shown(humanize(measurement.metric)) },
    {
      label: "Guardrail",
      value:
        measurement.guardrail === undefined
          ? { kind: "absent", reason: "not_set" }
          : shown(guardrailText(measurement.guardrail)),
    },
  ];
}

const EXECUTOR_NOTES: Readonly<Record<Proposal["executor"], string>> = {
  meta_mcp: "Approved changes apply through the Meta Ads connector within 5 minutes.",
  amazon_ads:
    "Approved changes apply through the Amazon Ads connector within 5 minutes, after it re-checks the campaign.",
  manual_google:
    "A Meta budget is lowered through the Meta Ads connector after approval. Raise the Google Ads budget by hand; the Action stays open until the next sync shows it.",
  manual_other: "Make this change by hand. The Action stays open until the next sync shows it or you mark it done.",
  none: "Nothing changes automatically. Mark the Action done when the work is finished.",
  n8n_flow: "Approving creates the flow in n8n from its template and turns it on.",
  listmonk: "Schedule the campaign in Listmonk after approving, then mark the Action done.",
  chatwoot: "Schedule the WhatsApp campaign in Chatwoot after approving, then mark the Action done.",
};

export function executorNote(proposal: Proposal): string {
  if (proposal.executor === "amazon_ads" && proposal.type === "resume_ads") {
    return "Resume the campaign by hand in Amazon Ads. The Action stays open until the next sync shows it active.";
  }
  if (proposal.executor === "manual_google" && proposal.type !== "budget_shift") {
    return "Make this change by hand in Google Ads. The Action stays open until the next sync shows it.";
  }
  return EXECUTOR_NOTES[proposal.executor];
}

export type EvidenceTable = {
  readonly key: string;
  readonly columns: readonly { readonly key: string; readonly label: string; readonly numeric: boolean }[];
  readonly rows: readonly (readonly Display[])[];
  readonly source: string;
};

export const SOURCE_NAMES: Readonly<Record<Evidence["source"], string>> = {
  sql: "Warehouse query",
  google_ads: "Google Ads MCP",
  meta_ads: "Meta Ads MCP",
  ga4: "GA4 MCP",
  citeladder: "CiteLadder MCP",
};

const numeric = z.union([z.number(), z.string().regex(/^-?\d+(\.\d+)?$/)]).transform(Number);

const SHARE_KEY = /(^|_)(share|lost_budget|lost_rank)$/;
const ID_KEY = /(^|_)id$/;

type ColumnFormat = "id" | "money" | "share" | "number" | "text";

export function cellText(column: string, value: unknown, format: ColumnFormat = formatOf(column, [value])): Display {
  if (value === null || value === undefined) return { kind: "absent", reason: "not_measured" };
  if (format === "id" && (typeof value === "string" || typeof value === "number")) return shown(String(value));
  const number = numeric.safeParse(value);
  if (number.success && format === "money") return shown(formatInr(number.data));
  if (number.success && format === "share") return shown(`${Math.round(number.data * 100)}%`);
  if (number.success && format === "number") {
    return shown(Number.isInteger(number.data) ? formatCount(number.data) : String(number.data));
  }
  return shown(typeof value === "string" || typeof value === "boolean" ? String(value) : JSON.stringify(value));
}

function formatOf(column: string, values: readonly unknown[]): ColumnFormat {
  if (ID_KEY.test(column)) return "id";
  const present = values.filter((value) => value !== null && value !== undefined);
  const numbers = present.map((value) => numeric.safeParse(value));
  if (present.length === 0 || numbers.some((number) => !number.success)) return "text";
  if (MONEY_KEY.test(column)) return "money";
  const fractions = numbers.every((number) => number.success && Math.abs(number.data) <= 1);
  return SHARE_KEY.test(column) && fractions ? "share" : "number";
}

function tableOf(
  records: readonly Readonly<Record<string, unknown>>[],
  meta: { key: string; source: string },
): EvidenceTable {
  const columns = [...new Set(records.flatMap((record) => Object.keys(record)))].map((key) => ({
    key,
    format: formatOf(
      key,
      records.map((record) => record[key]),
    ),
  }));
  return {
    ...meta,
    columns: columns.map((column) => ({
      key: column.key,
      label: humanize(column.key),
      numeric: column.format !== "id" && column.format !== "text",
    })),
    rows: records.map((record) => columns.map((column) => cellText(column.key, record[column.key], column.format))),
  };
}

const rowsSchema = z.array(z.record(z.string(), z.unknown())).min(1);

function scalars(record: Readonly<Record<string, unknown>>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(record).filter(([, value]) => value === null || typeof value !== "object"));
}

function platformTables(result: Readonly<Record<string, unknown>>, meta: { key: string; source: string }) {
  const summary = scalars(result);
  const lists = Object.entries(result).flatMap(([name, value]) => {
    const rows = rowsSchema.safeParse(value);
    return rows.success ? [{ name, rows: rows.data.map(scalars) }] : [];
  });
  const summarized = Object.keys(summary).length > 0 || lists.length === 0;
  const alone = !summarized && lists.length === 1;
  const tables = lists.map(({ name, rows }) => {
    const source = alone ? meta.source : `${meta.source}, ${humanize(name).toLowerCase()}`;
    return tableOf(rows, { source, key: `${meta.key}-${name}` });
  });
  return summarized ? [tableOf([summary], meta), ...tables] : tables;
}

const EVIDENCE_FLOORS = { identity: 160, text: 128, numeric: 88 } as const;

export function evidenceFloor(column: { readonly numeric: boolean }, index: number): number {
  if (index === 0) return EVIDENCE_FLOORS.identity;
  return column.numeric ? EVIDENCE_FLOORS.numeric : EVIDENCE_FLOORS.text;
}

export function evidenceMinWidth(columns: EvidenceTable["columns"]): number {
  return columns.reduce((sum, column, index) => sum + evidenceFloor(column, index), 0);
}

export function evidenceTables(evidence: readonly Evidence[]): EvidenceTable[] {
  return evidence.flatMap((item, index) => {
    const key = `${item.source}-${index}`;
    if (item.source === "sql") {
      if (item.query === PAGE_CHECK_EVIDENCE) return [tableOf(item.snapshot, { key, source: PAGE_CHECK_RAISER })];
      return [tableOf(item.snapshot, { key, source: `${SOURCE_NAMES.sql} (${formatCount(item.rows)} rows)` })];
    }
    return platformTables(item.result, { key, source: `${SOURCE_NAMES[item.source]} (${item.call})` });
  });
}

export type TimelineItem = {
  readonly id: string;
  readonly title: string;
  readonly detail?: string;
  readonly by: string;
  readonly when: string;
};

const payloadSchema = z
  .object({
    note: z.string().optional(),
    reason: z.string().optional(),
    by: z.string().optional(),
    by_hand: z.boolean().optional(),
    raise: z.object({ ref: z.string(), daily_paise: z.number() }).optional(),
    kind: z.string().optional(),
    outcome: z.string().optional(),
    cause: z.string().optional(),
    metric: z.string().optional(),
    change_pct: z.number().nullable().optional(),
    before: z.record(z.string(), z.unknown()).optional(),
    after: z.record(z.string(), z.unknown()).optional(),
  })
  .catch({});
type Payload = z.output<typeof payloadSchema>;

function textOf(value: Display): string {
  return value.kind === "shown" ? value.text : "—";
}

const EDIT_LABELS: ReadonlyMap<string, string> = new Map([
  ["amount_paise_month", "Monthly amount"],
  ["target_paise", "Price"],
  ["change_pct", "Bid change, %"],
]);

function editText(payload: Payload): string {
  const before = payload.before ?? {};
  return Object.entries(payload.after ?? {})
    .map(([field, value]) => {
      const from = textOf(cellText(field, before[field]));
      return `${EDIT_LABELS.get(field) ?? humanize(field)}: ${from} → ${textOf(cellText(field, value))}`;
    })
    .join(", ");
}

function pctText(pct: number): string {
  return `${pct > 0 ? "up" : "down"} ${Math.abs(Math.round(pct))}%`;
}

function measuredTitle(payload: Payload): string {
  const metric = humanize(payload.metric ?? "result").toLowerCase();
  const pct = payload.change_pct ?? null;
  switch (payload.outcome) {
    case "improved":
      return pct === null ? `Verified: ${metric} improved` : `Verified: ${metric} ${pctText(pct)}`;
    case "no_effect":
      return `No effect measured on ${metric}`;
    default:
      return payload.cause === TOO_FEW_VISITS
        ? `Not measured: too few visits to judge ${metric}`
        : `Not measured: ${metric} had no data`;
  }
}

export function measuredText(payload: unknown): string {
  return measuredTitle(payloadSchema.parse(payload));
}

const NOTE_TITLES: Readonly<Record<string, string>> = {
  execution_started: "Execution started",
  execution_error: "An execution attempt failed and will be retried",
  bids_planned: "New bids worked out",
  launch_waiting: "Waiting for Meta; the launch continues within two hours",
  guardrail_breach: "Guardrail breached; a revert Action was raised",
};

function executedTitle(payload: Payload): string {
  switch (payload.by) {
    case "marketer":
      return "Marked done";
    case "detected":
      return "Change detected in the next sync";
    default:
      return "Change applied";
  }
}

type Scope = { readonly created: string; readonly campaigns: ReadonlyMap<string, CampaignInfo> };

function raiseText(payload: Payload, campaigns: Scope["campaigns"]): Pick<TimelineItem, "title" | "detail"> {
  const raise = payload.raise ?? { ref: "", daily_paise: 0 };
  const target = `${campaignLabel(raise.ref, campaigns)} by ${formatInr(raise.daily_paise)} a day`;
  return payload.by_hand === true
    ? {
        title: "Waiting for both budget changes",
        detail: `Meta Ads is not connected. Move the budget by hand, raising ${target}.`,
      }
    : {
        title: "Meta budget lowered",
        detail: `Raise ${target} in Google Ads. The Action stays open until the next sync shows it.`,
      };
}

function eventText(event: ActionTimelineEvent, scope: Scope): Pick<TimelineItem, "title" | "detail"> {
  const { created, campaigns } = scope;
  const payload = payloadSchema.parse(event.payload);
  const note = payload.note;
  switch (event.type) {
    case "created":
      return { title: created };
    case "approved":
      return { title: "Approved", ...(note === undefined ? {} : { detail: note }) };
    case "edited":
      return { title: "Amounts edited", detail: editText(payload) };
    case "declined":
      return { title: `Declined: ${payload.reason ?? "no reason"}`, ...(note === undefined ? {} : { detail: note }) };
    case "executed":
      return {
        title: executedTitle(payload),
        ...(note === undefined ? {} : { detail: note }),
      };
    case "execution_failed":
      return { title: "Execution stopped", ...(note === undefined ? {} : { detail: note }) };
    case "measured":
      return { title: measuredTitle(payload) };
    case "note":
      return payload.raise === undefined
        ? { title: NOTE_TITLES[payload.kind ?? ""] ?? "Note", ...(note === undefined ? {} : { detail: note }) }
        : raiseText(payload, campaigns);
    default: {
      const unreachable: never = event.type;
      return unreachable;
    }
  }
}

export function timeline(detail: ActionDetail, timeZone: string): TimelineItem[] {
  const created = createdTitle(detail);
  return detail.events.map((event) => ({
    id: event.id,
    ...eventText(event, { created, campaigns: detail.campaigns }),
    by: event.actorName ?? "CiteLadder",
    when: formatWhen(event.at, timeZone),
  }));
}

export function doneAllowed(detail: ActionDetail): boolean {
  const approved = detail.events.find((event) => event.type === "approved");
  return canMarkDone({
    status: detail.status,
    proposal: detail.proposal,
    measurement: detail.measurement,
    hasExecution: approved !== undefined && hasExecutionInput(approved.payload),
  });
}

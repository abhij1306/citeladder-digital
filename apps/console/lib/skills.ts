import {
  ACTION_STATUSES,
  ALL_CAMPAIGNS,
  capReason,
  formatInr,
  inrPerUsdFromEnv,
  LIMITS,
  skillKeySchema,
  usdMicrosToPaise,
  type Display,
  type Evidence,
  type SkillFinding,
  type SkillInputField,
  type SkillInputs,
  type SkillInputValues,
  type SkillRunStatus,
} from "@citeladder/core";
import type { SkillBoard, SkillChoices } from "@citeladder/db";
import { z } from "zod";
import { SOURCE_NAMES, STATUS_LOOK, type Look } from "./actions";
import { formatCount } from "./insights";

export const runBodySchema = z.object({ inputs: z.record(z.string(), z.unknown()).default({}) });

export const historyQuerySchema = z.object({
  skill: skillKeySchema.optional(),
  page: z.coerce.number().int().min(1).max(LIMITS.skillRunPagesMax).default(1),
});

export function inrPerUsd(): number {
  return inrPerUsdFromEnv(process.env);
}

export function boardJson(board: SkillBoard) {
  return {
    skills: board.skills.map((skill) => ({
      key: skill.skillKey,
      title: skill.title,
      description: skill.description,
      inputs: skill.inputs satisfies SkillInputs,
      enabled: skill.enabled,
      last_run: skill.lastRun,
      cost_today_usd_micros: skill.costTodayUsdMicros,
    })),
    cap: {
      spent_today_paise: board.cap.spentPaise,
      cap_paise: board.cap.capPaise,
      blocked: board.blocked,
      reason: board.blocked ? capReason(board.cap) : null,
    },
  };
}

export const SKILL_STATUS_LOOK: Readonly<Record<SkillRunStatus, Look>> = {
  queued: { tone: "info", word: "Queued" },
  running: { tone: "info", word: "Running" },
  ok: { tone: "positive", word: "Done" },
  failed: { tone: "negative", word: "Failed" },
  budget_stopped: { tone: "warning", word: "Stopped at budget" },
};

export function isOpenRun(status: SkillRunStatus): boolean {
  return status === "queued" || status === "running";
}

export function skillCost(micros: number, rate: number): string {
  return formatInr(usdMicrosToPaise(micros, rate));
}

const SECONDS_PER_MINUTE = 60;

export function runTime(run: { readonly startedAt: Date; readonly finishedAt: Date | null }): Display {
  if (run.finishedAt === null) return { kind: "absent", reason: "not_applicable" };
  const seconds = Math.max(0, Math.round((run.finishedAt.getTime() - run.startedAt.getTime()) / 1000));
  const minutes = Math.floor(seconds / SECONDS_PER_MINUTE);
  const rest = seconds % SECONDS_PER_MINUTE;
  return { kind: "shown", text: minutes === 0 ? `${rest} s` : `${minutes} min ${rest} s` };
}

export type ChoiceNames = {
  readonly campaigns: ReadonlyMap<string, string>;
  readonly products: ReadonlyMap<string, string>;
};

export function choiceNames(choices: SkillChoices): ChoiceNames {
  return {
    campaigns: new Map(choices.campaigns.map((campaign) => [campaign.ref, campaign.name])),
    products: new Map(choices.products.map((product) => [product.id, product.title])),
  };
}

function monthName(month: string): string {
  return new Intl.DateTimeFormat("en-IN", { timeZone: "UTC", month: "short", year: "numeric" }).format(
    new Date(`${month}-01T00:00:00Z`),
  );
}

function inputText(field: SkillInputField, value: SkillInputValues[string] | undefined, names: ChoiceNames): string {
  switch (field.kind) {
    case "period_days":
      return `${typeof value === "number" ? value : field.default} days`;
    case "campaign":
      return typeof value === "string" && value !== ALL_CAMPAIGNS
        ? (names.campaigns.get(value) ?? value)
        : "All campaigns";
    case "account":
      return typeof value === "string" ? value : "Connected account";
    case "product":
      return typeof value === "string" ? (names.products.get(value) ?? value) : "Any product";
    case "url":
      return typeof value === "string" ? value : "Top 20 by spend";
    case "month":
      return typeof value === "string" ? monthName(value) : "Last full month";
    default: {
      const unreachable: never = field;
      return unreachable;
    }
  }
}

export function inputsSummary(inputs: SkillInputs, values: SkillInputValues, names: ChoiceNames): string {
  if (inputs.fields.length === 0) return "No inputs";
  return inputs.fields.map((field) => `${field.label}: ${inputText(field, values[field.key], names)}`).join(" · ");
}

export type EvidenceItem = { readonly key: string; readonly source: string; readonly detail: string };

function evidenceKey(item: Evidence): string {
  return item.source === "sql" ? `sql:${item.query}` : `${item.source}:${item.call}`;
}

export function evidenceItems(findings: readonly SkillFinding[]): readonly EvidenceItem[] {
  const seen = new Map<string, EvidenceItem>();
  for (const item of findings.flatMap((finding) => finding.evidence)) {
    const key = evidenceKey(item);
    if (seen.has(key)) continue;
    seen.set(
      key,
      item.source === "sql"
        ? { key, source: `${SOURCE_NAMES.sql} (${formatCount(item.rows)} rows)`, detail: item.query }
        : { key, source: SOURCE_NAMES[item.source], detail: item.call },
    );
  }
  return [...seen.values()];
}

export function findingSources(finding: SkillFinding): string {
  return [...new Set(finding.evidence.map((item) => SOURCE_NAMES[item.source]))].join(", ");
}

const actionStatusSchema = z.enum(ACTION_STATUSES);
const UNKNOWN_STATUS: Look = { tone: "neutral", word: "Unknown" };

export function actionLook(status: string): Look {
  const parsed = actionStatusSchema.safeParse(status);
  return parsed.success ? STATUS_LOOK[parsed.data] : UNKNOWN_STATUS;
}

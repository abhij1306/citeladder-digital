import { FLOW_TEMPLATES, type FlowTemplate } from "@citeladder/adapters/n8n";
import { LIMITS, type Proposal } from "@citeladder/core";
import type { StoredAction } from "./store.ts";

export type Detect =
  | { readonly kind: "budget"; readonly from: string; readonly to: string }
  | { readonly kind: "budget_raised"; readonly ref: string }
  | { readonly kind: "campaign_status"; readonly targets: readonly string[]; readonly want: "paused" | "active" }
  | { readonly kind: "feed_issues"; readonly params: Readonly<Record<string, unknown>> }
  | { readonly kind: "marketer" };

export type Plan =
  | { readonly kind: "meta_budget"; readonly from: string; readonly to: string; readonly dailyPaise: number }
  | { readonly kind: "meta_source"; readonly from: string; readonly to: string; readonly dailyPaise: number }
  | { readonly kind: "meta_pause"; readonly adIds: readonly string[] }
  | { readonly kind: "meta_retire"; readonly creativeId: string }
  | {
      readonly kind: "meta_launch";
      readonly draftId: string;
      readonly campaignId: string;
      readonly adSetId: string;
      readonly itemIds: readonly string[];
    }
  | { readonly kind: "n8n_flow"; readonly template: FlowTemplate; readonly segmentId: string }
  | { readonly kind: "messaging"; readonly engine: "listmonk" | "chatwoot"; readonly segmentId: string }
  | { readonly kind: "manual"; readonly detect: Detect }
  | { readonly kind: "refused"; readonly note: string };

const META_REF = /^meta:(\d{1,30})$/;
const MARKETER: Plan = { kind: "manual", detect: { kind: "marketer" } };

export function metaId(ref: string): string | null {
  return META_REF.exec(ref)?.[1] ?? null;
}

function metaIds(refs: readonly string[]): string[] | null {
  const ids = refs.map(metaId);
  return ids.every((id): id is string => id !== null) ? ids : null;
}

const templates = new Set<string>(FLOW_TEMPLATES);

function isFlowTemplate(value: string): value is FlowTemplate {
  return templates.has(value);
}

function budgetPlan(proposal: Extract<Proposal, { type: "budget_shift" }>): Plan {
  const dailyPaise = Math.round(proposal.amount_paise_month / LIMITS.budgetShiftDaysPerMonth);
  const shift = { from: proposal.from, to: proposal.to, dailyPaise };
  const metaSource = metaId(proposal.from) !== null && metaId(proposal.to) === null;
  if (proposal.executor === "manual_google" && metaSource && dailyPaise >= 1) return { kind: "meta_source", ...shift };
  if (proposal.executor !== "meta_mcp") {
    return { kind: "manual", detect: { kind: "budget", from: proposal.from, to: proposal.to } };
  }
  const ids = metaIds([proposal.from, proposal.to]);
  if (ids === null) return { kind: "refused", note: "a Meta budget shift needs two Meta campaigns (meta:<id>)" };
  if (dailyPaise < 1) return { kind: "refused", note: "the monthly amount is less than one paisa a day" };
  return { kind: "meta_budget", ...shift };
}

function pausePlan(proposal: Extract<Proposal, { type: "pause_ads" }>): Plan {
  if (proposal.executor !== "meta_mcp") {
    return { kind: "manual", detect: { kind: "campaign_status", targets: proposal.targets, want: "paused" } };
  }
  const adIds = metaIds(proposal.targets);
  return adIds === null
    ? { kind: "refused", note: "Meta can only pause Meta campaigns or ads (meta:<id>)" }
    : { kind: "meta_pause", adIds };
}

function feedPlan(action: StoredAction): Plan {
  return action.measurement.query_id === "open_feed_issues"
    ? { kind: "manual", detect: { kind: "feed_issues", params: action.measurement.params } }
    : MARKETER;
}

function launchPlan(proposal: Extract<Proposal, { type: "launch_ads" }>): Plan {
  const campaignId = metaId(proposal.campaign);
  const adSetId = metaId(proposal.ad_set);
  if (campaignId === null || adSetId === null) {
    return { kind: "refused", note: "a launch needs a Meta campaign and ad set (meta:<id>)" };
  }
  return { kind: "meta_launch", draftId: proposal.draft_id, campaignId, adSetId, itemIds: proposal.items };
}

export function planFor(action: StoredAction): Plan {
  const { proposal } = action;
  switch (proposal.type) {
    case "budget_shift":
      return budgetPlan(proposal);
    case "pause_ads":
      return pausePlan(proposal);
    case "resume_ads":
      return { kind: "manual", detect: { kind: "campaign_status", targets: proposal.targets, want: "active" } };
    case "retire_creative": {
      if (proposal.executor !== "meta_mcp") return MARKETER;
      const creativeId = metaId(proposal.creative_id);
      return creativeId === null
        ? { kind: "refused", note: `${proposal.creative_id} is not a Meta creative (meta:<id>)` }
        : { kind: "meta_retire", creativeId };
    }
    case "fix_price":
    case "fix_listing":
      return feedPlan(action);
    case "create_flow":
      return isFlowTemplate(proposal.template)
        ? { kind: "n8n_flow", template: proposal.template, segmentId: proposal.segment_id }
        : { kind: "refused", note: `${proposal.template} is not a shipped n8n flow template` };
    case "segment_campaign":
      return { kind: "messaging", engine: proposal.executor, segmentId: proposal.segment_id };
    case "launch_ads":
      return launchPlan(proposal);
    case "bid_change":
    case "add_negative":
    case "copy_change":
    case "content_brief":
    case "creative_brief":
    case "investigate":
    case "test_plan":
      return MARKETER;
    default: {
      const unreachable: never = proposal;
      return unreachable;
    }
  }
}

export function budgetRefs(plan: Plan): readonly string[] {
  if (plan.kind === "meta_budget" || plan.kind === "meta_source") return [plan.from, plan.to];
  if (plan.kind === "manual" && plan.detect.kind === "budget") return [plan.detect.from, plan.detect.to];
  return [];
}

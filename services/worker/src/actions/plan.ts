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
  | { readonly kind: "amazon_budget"; readonly from: string; readonly to: string; readonly dailyPaise: number }
  | { readonly kind: "amazon_pause"; readonly campaignIds: readonly string[] }
  | { readonly kind: "amazon_negatives"; readonly campaignId: string; readonly terms: readonly string[] }
  | { readonly kind: "amazon_bids"; readonly campaignId: string; readonly changePct: number }
  | {
      readonly kind: "meta_launch";
      readonly draftId: string;
      readonly adSets: readonly {
        readonly campaignId: string;
        readonly adSetId: string;
        readonly itemIds: readonly string[];
      }[];
    }
  | { readonly kind: "n8n_flow"; readonly template: FlowTemplate; readonly segmentId: string }
  | { readonly kind: "messaging"; readonly engine: "listmonk" | "chatwoot"; readonly segmentId: string }
  | { readonly kind: "manual"; readonly detect: Detect }
  | { readonly kind: "refused"; readonly note: string };

const META_REF = /^meta:(\d{1,30})$/;
const AMAZON_REF = /^amazon_ads:(\d{1,30})$/;
const MARKETER: Plan = { kind: "manual", detect: { kind: "marketer" } };

export function metaId(ref: string): string | null {
  return META_REF.exec(ref)?.[1] ?? null;
}

export function amazonId(ref: string): string | null {
  return AMAZON_REF.exec(ref)?.[1] ?? null;
}

function idsOf(refs: readonly string[], parse: (ref: string) => string | null): string[] | null {
  const ids = refs.map(parse);
  return ids.every((id): id is string => id !== null) ? ids : null;
}

function metaIds(refs: readonly string[]): string[] | null {
  return idsOf(refs, metaId);
}

const templates = new Set<string>(FLOW_TEMPLATES);

function isFlowTemplate(value: string): value is FlowTemplate {
  return templates.has(value);
}

function budgetPlan(proposal: Extract<Proposal, { type: "budget_shift" }>): Plan {
  const dailyPaise = Math.round(proposal.amount_paise_month / LIMITS.budgetShiftDaysPerMonth);
  const shift = { from: proposal.from, to: proposal.to, dailyPaise };
  if (proposal.executor === "amazon_ads") {
    if (idsOf([proposal.from, proposal.to], amazonId) === null) {
      return { kind: "refused", note: "an Amazon budget shift needs two Amazon campaigns (amazon_ads:<id>)" };
    }
    if (dailyPaise < 1) return { kind: "refused", note: "the monthly amount is less than one paisa a day" };
    return { kind: "amazon_budget", ...shift };
  }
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
  if (proposal.executor === "amazon_ads") {
    const campaignIds = idsOf(proposal.targets, amazonId);
    return campaignIds === null
      ? { kind: "refused", note: "Amazon Ads can only pause Amazon campaigns (amazon_ads:<id>)" }
      : { kind: "amazon_pause", campaignIds };
  }
  if (proposal.executor !== "meta_mcp") {
    return { kind: "manual", detect: { kind: "campaign_status", targets: proposal.targets, want: "paused" } };
  }
  const adIds = metaIds(proposal.targets);
  return adIds === null
    ? { kind: "refused", note: "Meta can only pause Meta campaigns or ads (meta:<id>)" }
    : { kind: "meta_pause", adIds };
}

function amazonCampaignPlan(proposal: Extract<Proposal, { type: "bid_change" | "add_negative" }>): Plan {
  if (proposal.executor !== "amazon_ads") return MARKETER;
  const ref = proposal.type === "bid_change" ? proposal.target : proposal.campaign;
  const campaignId = amazonId(ref);
  if (campaignId === null) return { kind: "refused", note: `${ref} is not an Amazon campaign (amazon_ads:<id>)` };
  return proposal.type === "bid_change"
    ? { kind: "amazon_bids", campaignId, changePct: proposal.change_pct }
    : { kind: "amazon_negatives", campaignId, terms: proposal.terms };
}

function feedPlan(action: StoredAction): Plan {
  return action.measurement.query_id === "open_feed_issues"
    ? { kind: "manual", detect: { kind: "feed_issues", params: action.measurement.params } }
    : MARKETER;
}

function launchPlan(proposal: Extract<Proposal, { type: "launch_ads" }>): Plan {
  const adSets = proposal.ad_sets.flatMap((adSet) => {
    const campaignId = metaId(adSet.campaign);
    const adSetId = metaId(adSet.ad_set);
    return campaignId === null || adSetId === null ? [] : [{ campaignId, adSetId, itemIds: adSet.items }];
  });
  if (adSets.length !== proposal.ad_sets.length) {
    return { kind: "refused", note: "a launch needs a Meta campaign and ad set (meta:<id>)" };
  }
  return { kind: "meta_launch", draftId: proposal.draft_id, adSets };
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
      return amazonCampaignPlan(proposal);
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
  if (plan.kind === "meta_budget" || plan.kind === "meta_source" || plan.kind === "amazon_budget") {
    return [plan.from, plan.to];
  }
  if (plan.kind === "manual" && plan.detect.kind === "budget") return [plan.detect.from, plan.detect.to];
  return [];
}

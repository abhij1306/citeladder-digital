import { z } from "zod";
import { LANDING_SOURCES, type AdPlatform, type Platform } from "./domain.ts";
import { isPaidMedium, landingSourceOf, paidPlatformOf, utmKey, type LandingVisit } from "./landing.ts";
import { LIMITS } from "./limits.ts";

export const LEAD_STAGES = ["new", "contacted", "qualified", "opportunity", "won", "lost"] as const;
export type LeadStage = (typeof LEAD_STAGES)[number];
export const QUALIFIED_STAGES = ["qualified", "opportunity", "won"] as const satisfies readonly LeadStage[];

export const LEAD_STAGE_NAMES: Readonly<Record<LeadStage, string>> = {
  new: "New",
  contacted: "Contacted",
  qualified: "Qualified",
  opportunity: "Opportunity",
  won: "Customer",
  lost: "Lost",
};

export const LEAD_RECORD_SOURCES = ["csv", "twenty"] as const;
export type LeadRecordSource = (typeof LEAD_RECORD_SOURCES)[number];

export const LEAD_MATCH_METHODS = ["campaign_id", "utm", "campaign_name", "source", "none"] as const;
export type LeadMatchMethod = (typeof LEAD_MATCH_METHODS)[number];

export const LEAD_ORIGINS = [...LANDING_SOURCES, "offline", "other", "not_recorded"] as const;
export type LeadOrigin = (typeof LEAD_ORIGINS)[number];

export function leadWord(value: string): string {
  return value.toLowerCase().replaceAll(/[^\p{L}\p{M}\p{N}]/gu, "");
}

const STAGE_WORDS: ReadonlyMap<string, LeadStage> = new Map([
  ["new", "new"],
  ["newlead", "new"],
  ["open", "new"],
  ["fresh", "new"],
  ["notcontacted", "new"],
  ["attemptedtocontact", "new"],
  ["contacted", "contacted"],
  ["connected", "contacted"],
  ["followup", "contacted"],
  ["incontact", "contacted"],
  ["qualified", "qualified"],
  ["prequalified", "qualified"],
  ["salesqualifiedlead", "qualified"],
  ["sql", "qualified"],
  ["opportunity", "opportunity"],
  ["proposal", "opportunity"],
  ["proposalsent", "opportunity"],
  ["negotiation", "opportunity"],
  ["negotiationreview", "opportunity"],
  ["won", "won"],
  ["closedwon", "won"],
  ["customer", "won"],
  ["converted", "won"],
  ["enrolled", "won"],
  ["lost", "lost"],
  ["closedlost", "lost"],
  ["lostlead", "lost"],
  ["disqualified", "lost"],
  ["unqualified", "lost"],
  ["notqualified", "lost"],
  ["notinterested", "lost"],
  ["junk", "lost"],
  ["junklead", "lost"],
  ["spam", "lost"],
  ["invalid", "lost"],
]);

export type LeadStageMap = Readonly<Record<string, LeadStage>>;
export const leadStageMapSchema = z.record(z.string().min(1).max(LIMITS.leadStageWordChars), z.enum(LEAD_STAGES));

export function leadStageOf(word: string, chosen: ReadonlyMap<string, LeadStage>): LeadStage | null {
  const key = leadWord(word);
  return chosen.get(key) ?? STAGE_WORDS.get(key) ?? null;
}

const PIPELINE_WORDS: ReadonlyMap<string, LeadStage> = new Map([
  ...STAGE_WORDS,
  ["screening", "contacted"],
  ["meeting", "qualified"],
]);

function pipelineStageOf(
  { value, label }: PipelineStep,
  chosen: ReadonlyMap<string, LeadStage>,
): LeadStage | undefined {
  const words = [leadWord(label), leadWord(value)];
  return [chosen, PIPELINE_WORDS]
    .flatMap((stages) => words.map((word) => stages.get(word)))
    .find((stage) => stage !== undefined);
}

type PipelineStep = { readonly value: string; readonly label: string };

export function pipelineStages(
  pipeline: readonly PipelineStep[],
  chosen: ReadonlyMap<string, LeadStage>,
): ReadonlyMap<string, LeadStage> {
  const stages = new Map<string, LeadStage>();
  let reached: LeadStage = "new";
  for (const step of pipeline) {
    const stage: LeadStage = pipelineStageOf(step, chosen) ?? reached;
    stages.set(step.value, stage);
    if (stage !== "lost") reached = stage;
  }
  return stages;
}

export function isQualifiedStage(stage: LeadStage): boolean {
  const qualified: readonly LeadStage[] = QUALIFIED_STAGES;
  return qualified.includes(stage);
}

export type LeadCampaign = {
  readonly platform: Platform;
  readonly campaignId: string;
  readonly name: string;
  readonly utmCampaign: string | null;
};

export type LeadTrail = LandingVisit & {
  readonly campaignId: string | null;
  readonly campaignName: string | null;
  readonly utmCampaign: string | null;
  readonly sourceLabel: string | null;
};

export type LeadAttribution = {
  readonly method: LeadMatchMethod;
  readonly platform: Platform | null;
  readonly campaignId: string | null;
  readonly origin: LeadOrigin;
};

export type LeadCampaignIndex = {
  readonly byId: ReadonlyMap<string, LeadCampaign | null>;
  readonly byUtm: ReadonlyMap<string, LeadCampaign | null>;
  readonly byName: ReadonlyMap<string, LeadCampaign | null>;
};

const AD_LABELS: ReadonlyMap<string, AdPlatform> = new Map([
  ["facebookads", "meta"],
  ["facebookad", "meta"],
  ["fbads", "meta"],
  ["fbad", "meta"],
  ["instagramads", "meta"],
  ["instagramad", "meta"],
  ["metaads", "meta"],
  ["metaad", "meta"],
  ["facebookleadads", "meta"],
  ["facebookleadad", "meta"],
  ["facebookleadform", "meta"],
  ["metaleadads", "meta"],
  ["metaleadform", "meta"],
  ["googleads", "google"],
  ["googlead", "google"],
  ["googleadwords", "google"],
  ["adwords", "google"],
  ["googleleadform", "google"],
  ["googlesearchads", "google"],
  ["youtubeads", "google"],
]);

const ORIGIN_LABELS: ReadonlyMap<string, LeadOrigin> = new Map([
  ["direct", "direct"],
  ["website", "direct"],
  ["web", "direct"],
  ["organic", "organic"],
  ["organicsearch", "organic"],
  ["seo", "organic"],
  ["referral", "referral"],
  ["externalreferral", "referral"],
  ["employeereferral", "referral"],
  ["partner", "referral"],
  ["chatgpt", "ai_assistant"],
  ["email", "email"],
  ["emailmarketing", "email"],
  ["whatsapp", "whatsapp"],
  ["facebook", "social"],
  ["instagram", "social"],
  ["linkedin", "social"],
  ["social", "social"],
  ["socialmedia", "social"],
  ["organicsocial", "social"],
  ["walkin", "offline"],
  ["phone", "offline"],
  ["phonecall", "offline"],
  ["coldcall", "offline"],
  ["event", "offline"],
  ["tradeshow", "offline"],
  ["offline", "offline"],
]);

function indexBy(
  campaigns: readonly LeadCampaign[],
  keyOf: (campaign: LeadCampaign) => string,
): ReadonlyMap<string, LeadCampaign | null> {
  const index = new Map<string, LeadCampaign | null>();
  for (const campaign of campaigns) {
    const key = keyOf(campaign);
    if (key !== "") index.set(key, index.has(key) ? null : campaign);
  }
  return index;
}

export function indexLeadCampaigns(campaigns: readonly LeadCampaign[]): LeadCampaignIndex {
  return {
    byId: indexBy(campaigns, (campaign) => campaign.campaignId),
    byUtm: indexBy(campaigns, (campaign) => utmKey(campaign.utmCampaign)),
    byName: indexBy(campaigns, (campaign) => utmKey(campaign.name)),
  };
}

function originOf(trail: LeadTrail): LeadOrigin {
  const medium = utmKey(trail.utmMedium);
  if (isPaidMedium(medium)) return "other";
  if (medium === "organic" || medium === "referral") return medium;
  if (medium !== "" || utmKey(trail.referrerDomain) !== "") return landingSourceOf(trail);
  const label = leadWord(trail.sourceLabel ?? trail.utmSource ?? "");
  if (label === "") return "not_recorded";
  return ORIGIN_LABELS.get(label) ?? "other";
}

export function matchLead(trail: LeadTrail, index: LeadCampaignIndex): LeadAttribution {
  const origin = originOf(trail);
  const candidates = [
    { method: "campaign_id", campaign: index.byId.get((trail.campaignId ?? "").trim()) },
    { method: "utm", campaign: index.byUtm.get(utmKey(trail.utmCampaign)) },
    { method: "campaign_name", campaign: index.byName.get(utmKey(trail.campaignName)) },
  ] as const;
  for (const { method, campaign } of candidates) {
    if (campaign !== undefined && campaign !== null) {
      return { method, platform: campaign.platform, campaignId: campaign.campaignId, origin };
    }
  }
  const platform = paidPlatformOf(trail) ?? AD_LABELS.get(leadWord(trail.sourceLabel ?? "")) ?? null;
  return { method: platform === null ? "none" : "source", platform, campaignId: null, origin };
}

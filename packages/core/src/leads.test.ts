import { describe, expect, it } from "vitest";
import { indexLeadCampaigns, leadStageOf, matchLead, pipelineStages, type LeadTrail } from "./leads.ts";

const index = indexLeadCampaigns([
  { platform: "meta", campaignId: "m1", name: "Admissions 2027", utmCampaign: "admissions" },
  { platform: "google", campaignId: "g1", name: "Brand search", utmCampaign: "brand" },
  { platform: "google", campaignId: "g2", name: "Courses", utmCampaign: null },
  { platform: "meta", campaignId: "m2", name: "Courses", utmCampaign: null },
]);

const EMPTY: LeadTrail = {
  campaignId: null,
  campaignName: null,
  utmCampaign: null,
  utmSource: null,
  utmMedium: null,
  referrerDomain: null,
  sourceLabel: null,
};

describe("matchLead", () => {
  it.each([
    ["campaign id beats UTM", { campaignId: "m1", utmCampaign: "brand" }, ["campaign_id", "meta", "m1"]],
    ["UTM beats name", { utmCampaign: " BRAND ", campaignName: "Admissions 2027" }, ["utm", "google", "g1"]],
    ["name", { campaignName: "admissions 2027" }, ["campaign_name", "meta", "m1"]],
    ["a name two campaigns share matches neither", { campaignName: "Courses" }, ["none", null, null]],
    ["paid medium without a known campaign", { utmSource: "fb", utmMedium: "cpc" }, ["source", "meta", null]],
    ["the CRM's ad source label", { sourceLabel: "Google AdWords" }, ["source", "google", null]],
    ["a plain Facebook label is not proof of an ad", { sourceLabel: "Facebook" }, ["none", null, null]],
  ])("%s", (_, trail, [method, platform, campaignId]) => {
    expect(matchLead({ ...EMPTY, ...trail }, index)).toMatchObject({ method, platform, campaignId });
  });

  it.each([
    [{}, "not_recorded"],
    [{ sourceLabel: "Walk-in" }, "offline"],
    [{ sourceLabel: "Alumni meet" }, "other"],
    [{ utmSource: "google", utmMedium: "organic" }, "organic"],
    [{ referrerDomain: "chatgpt.com" }, "ai_assistant"],
    [{ utmSource: "linkedin", utmMedium: "cpc" }, "other"],
  ])("names the origin of %j", (trail, origin) => {
    expect(matchLead({ ...EMPTY, ...trail }, index).origin).toBe(origin);
  });
});

describe("leadStageOf", () => {
  it("reads common CRM words, lets the client's own choice win and leaves unknown words unknown", () => {
    const chosen = new Map([["converted", "qualified" as const]]);
    expect(leadStageOf("Closed - Won", new Map())).toBe("won");
    expect(leadStageOf("Converted", chosen)).toBe("qualified");
    expect(leadStageOf("Counselling done", new Map())).toBeNull();
  });
});

describe("pipelineStages", () => {
  const step = (value: string, label = value) => ({ value, label });

  it("reads the CRM's own pipeline and gives a step it does not know the stage before it", () => {
    const pipeline = [
      step("NEW"),
      step("SCREENING"),
      step("SITE_VISIT", "Site visit"),
      step("MEETING"),
      step("PROPOSAL"),
      step("OPTION_9", "Lost"),
      step("LEGAL"),
      step("CUSTOMER"),
    ];
    expect([...pipelineStages(pipeline, new Map()).values()]).toEqual([
      "new",
      "contacted",
      "contacted",
      "qualified",
      "opportunity",
      "lost",
      "opportunity",
      "won",
    ]);
    const chosen = new Map([["sitevisit", "qualified" as const]]);
    expect(pipelineStages(pipeline, chosen).get("SITE_VISIT")).toBe("qualified");
  });

  it("reads a step by its label before its value", () => {
    const pipeline = [step("OPTION_1", "Screening"), step("CUSTOMER", "Meeting"), step("WON", "Proposal")];
    expect([...pipelineStages(pipeline, new Map()).values()]).toEqual(["contacted", "qualified", "opportunity"]);
  });

  it("puts the client's own choice for a step's value before what its label usually means", () => {
    const chosen = new Map([["sitevisit", "contacted" as const]]);
    expect(pipelineStages([step("SITE_VISIT", "Qualified")], chosen).get("SITE_VISIT")).toBe("contacted");
  });
});

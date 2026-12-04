import { describe, expect, it } from "vitest";
import { indexCampaigns, matchOrder, type MatchCampaign, type MatchOrder } from "./rules.ts";

const campaigns: MatchCampaign[] = [
  { platform: "meta", campaignId: "m1", utmCampaign: "AC_Blankets", couponCode: null },
  { platform: "google", campaignId: "g1", utmCampaign: "shopping_bed_covers", couponCode: null },
  { platform: "whatsapp", campaignId: "wa1", utmCampaign: null, couponCode: "COMEBACK10" },
  { platform: "email", campaignId: "e1", utmCampaign: "welcome_series", couponCode: "WELCOME5" },
  { platform: "social", campaignId: "s1", utmCampaign: "reels", couponCode: null },
];
const index = indexCampaigns(campaigns);

function order(change: Partial<MatchOrder>): MatchOrder {
  return {
    discountCodes: [],
    utmSource: null,
    utmMedium: null,
    utmCampaign: null,
    referrerDomain: null,
    financialStatus: "paid",
    cancelled: false,
    ...change,
  };
}

function attribution(change: Partial<MatchOrder>) {
  const outcome = matchOrder(order(change), index);
  if (outcome.kind !== "attributed") throw new Error("expected an attribution");
  return outcome.attribution;
}

describe("order matching rule 1: coupon codes", () => {
  it("matches a code mapped to a campaign, ignoring case", () => {
    expect(attribution({ discountCodes: ["comeback10"] })).toMatchObject({
      method: "coupon",
      platform: "whatsapp",
      channel: "whatsapp",
      campaignId: "wa1",
    });
  });

  it("wins over a landing UTM campaign", () => {
    expect(attribution({ discountCodes: ["COMEBACK10"], utmCampaign: "ac_blankets" })).toMatchObject({
      method: "coupon",
      campaignId: "wa1",
    });
  });

  it("takes the first mapped code on a multi-code order", () => {
    expect(attribution({ discountCodes: ["FREESHIP", "WELCOME5", "COMEBACK10"] })).toMatchObject({
      method: "coupon",
      campaignId: "e1",
    });
  });

  it("falls through to the UTM rule when no code is mapped", () => {
    expect(attribution({ discountCodes: ["FREESHIP"], utmCampaign: "reels" })).toMatchObject({
      method: "utm",
      campaignId: "s1",
    });
  });
});

describe("order matching rule 2: landing utm_campaign", () => {
  it("maps utm_campaign to campaigns.utm_campaign case-insensitively", () => {
    expect(attribution({ utmSource: "facebook", utmMedium: "paid_social", utmCampaign: "ac_BLANKETS" })).toMatchObject({
      method: "utm",
      platform: "meta",
      channel: "meta_ads",
      campaignId: "m1",
      landingSource: "direct",
    });
    expect(attribution({ utmSource: "listmonk", utmMedium: "email", utmCampaign: "Welcome_Series" })).toMatchObject({
      method: "utm",
      channel: "email",
      landingSource: "email",
    });
  });
});

describe("order matching rule 3: no campaign", () => {
  it("records no campaign and a landing source from the UTM medium or referrer", () => {
    const none = { method: "none", channel: null, campaignId: null };
    expect(attribution({})).toEqual({ ...none, platform: null, landingSource: "direct" });
    expect(attribution({ referrerDomain: "google.com" })).toMatchObject({ ...none, landingSource: "organic" });
    expect(attribution({ referrerDomain: "google.co.in" })).toMatchObject({ landingSource: "organic" });
    expect(attribution({ referrerDomain: "search.yahoo.com" })).toMatchObject({ landingSource: "organic" });
    expect(attribution({ referrerDomain: "google.attacker.example" })).toMatchObject({ landingSource: "referral" });
    expect(attribution({ referrerDomain: "homedecor-ideas.example" })).toMatchObject({ landingSource: "referral" });
    expect(attribution({ referrerDomain: "instagram.com" })).toMatchObject({ landingSource: "social" });
    expect(attribution({ utmMedium: "email", utmCampaign: "unknown" })).toMatchObject({ landingSource: "email" });
    expect(attribution({ utmMedium: "whatsapp" })).toMatchObject({ landingSource: "whatsapp" });
  });

  it("recognises AI assistant referrers and utm_source values", () => {
    expect(attribution({ referrerDomain: "chatgpt.com" })).toMatchObject({
      method: "none",
      landingSource: "ai_assistant",
    });
    expect(attribution({ referrerDomain: "perplexity.ai" })).toMatchObject({ landingSource: "ai_assistant" });
    expect(attribution({ utmSource: "chatgpt.com", referrerDomain: "google.com" })).toMatchObject({
      landingSource: "ai_assistant",
    });
  });

  it("keeps the paid platform of an unmatched order that landed on a paid medium", () => {
    expect(
      attribution({ utmSource: "facebook", utmMedium: "paid_social", utmCampaign: "{{campaign.name}}" }),
    ).toMatchObject({ method: "none", platform: "meta", channel: null, landingSource: "direct" });
    expect(attribution({ utmSource: "google", utmMedium: "cpc" })).toMatchObject({ platform: "google" });
    expect(attribution({ utmMedium: "cpc", referrerDomain: "l.facebook.com" })).toMatchObject({ platform: "meta" });
    expect(attribution({ utmSource: "newsletter-partner", utmMedium: "cpc" })).toMatchObject({ platform: null });
    expect(attribution({ referrerDomain: "l.facebook.com" })).toMatchObject({
      platform: null,
      landingSource: "social",
    });
  });
});

describe("orders that do not count", () => {
  it("excludes cancelled, refunded and voided orders but keeps partial refunds", () => {
    const coupon = { discountCodes: ["COMEBACK10"] };
    expect(matchOrder(order({ ...coupon, cancelled: true }), index)).toEqual({ kind: "excluded" });
    expect(matchOrder(order({ ...coupon, financialStatus: "refunded" }), index)).toEqual({ kind: "excluded" });
    expect(matchOrder(order({ ...coupon, financialStatus: "voided" }), index)).toEqual({ kind: "excluded" });
    expect(attribution({ ...coupon, financialStatus: "partially_refunded" })).toMatchObject({ method: "coupon" });
  });
});

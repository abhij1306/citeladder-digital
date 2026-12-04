import { describe, expect, it } from "vitest";
import { critiqueOf, draftMeta, generatorView, newDraftSchema, uploadSchema } from "./ad-drafts";

const api = {
  kind: "api" as const,
  endpoint: "https://media.example.com",
  model: "image-1",
  secret_ref: "MEDIA_GENERATOR_API_KEY",
  monthly_count_cap: 3,
  monthly_paise_cap: 50_000,
  cost_per_generation_paise: 5_000,
};

describe("ad draft views", () => {
  it("hides Generate for kind none and shows usage against both caps otherwise", () => {
    expect(generatorView({ kind: "none" }, { count: 0, paise: 0 })).toEqual({ kind: "off" });
    expect(generatorView(api, { count: 2, paise: 10_000 })).toEqual({
      kind: "on",
      usage: "2 of 3 generations this month · ₹100 of ₹500",
      disabled: null,
    });
    expect(generatorView(api, { count: 3, paise: 15_000 })).toMatchObject({
      disabled: "This client reached its monthly generation cap.",
    });
  });

  it("states placement, ad set and the paused start", () => {
    expect(draftMeta({ placement: "stories_reels", adSetRef: "meta:120000002001" })).toBe(
      "Stories and Reels · Ad set 120000002001 · Ads start paused",
    );
  });

  it("joins distinct critique notes", () => {
    expect(critiqueOf([null, "Offer missing.", "Offer missing.", "First line too long."])).toBe(
      "Offer missing. First line too long.",
    );
    expect(critiqueOf([null, null])).toBeNull();
  });

  it("accepts only Meta refs, numeric ad sets and known asset types", () => {
    const draft = {
      brief: "Cool quilts",
      product_id: null,
      campaign_ref: "meta:1",
      ad_set_id: "2",
      placement: "feeds",
      brief_action_id: null,
    };
    expect(newDraftSchema.safeParse(draft).success).toBe(true);
    expect(newDraftSchema.safeParse({ ...draft, campaign_ref: "google:1" }).success).toBe(false);
    expect(newDraftSchema.safeParse({ ...draft, ad_set_id: "act_2" }).success).toBe(false);
    expect(uploadSchema.safeParse({ content_type: "image/png", data: "iVBORw0K" }).success).toBe(true);
    expect(uploadSchema.safeParse({ content_type: "text/html", data: "iVBORw0K" }).success).toBe(false);
  });
});

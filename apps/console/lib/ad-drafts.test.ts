import { describe, expect, it } from "vitest";
import {
  base64Bytes,
  critiqueOf,
  draftMeta,
  generatorView,
  newDraftSchema,
  rsaExport,
  uploadSchema,
} from "./ad-drafts";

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
      video: null,
    });
    const runway = { ...api, kind: "runway" as const, model: "gen4.5" as const, seconds: 5 };
    expect(generatorView(runway, { count: 0, paise: 0 })).toMatchObject({
      video: "Makes one vertical 5-second video for ₹50.",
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

  it("exports RSA rows with Google UTM tags instead of the Meta ones", () => {
    const variant = (text: string) => ({ text, note: null });
    const copy = {
      primary_text: [variant("Cool cotton"), variant("Soft nights"), variant("Summer ready")],
      headline: [variant("Sleep cooler"), variant("King size"), variant("Pre-washed")],
      description: [variant("Free delivery"), variant("Easy returns"), variant("Order online")],
    };
    const url =
      "https://shop.example/p?utm_source=facebook&utm_medium=paid_social&utm_campaign=ac_blankets&utm_content=draft-1";
    expect(rsaExport({ copy, items: [] })).toBeNull();
    const result = rsaExport({ copy, items: [{ url }] });
    expect(result?.kind).toBe("ok");
    expect(result?.kind === "ok" ? result.csv : "").toContain(
      "https://shop.example/p?utm_source=google&utm_medium=cpc&utm_campaign=ac_blankets",
    );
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
    const upload = { content_type: "image/png", data: "iVBORw0K", file_name: "quilt.png", cover: null };
    const cover = { content_type: "image/jpeg", data: "iVBORw0K" };
    expect(uploadSchema.safeParse(upload).success).toBe(true);
    expect(uploadSchema.safeParse({ ...upload, content_type: "text/html" }).success).toBe(false);
    expect(uploadSchema.safeParse({ ...upload, data: "A" }).success).toBe(false);
    expect(uploadSchema.safeParse({ ...upload, data: "iVBORw0" }).success).toBe(false);
    expect(uploadSchema.safeParse({ ...upload, cover }).success).toBe(false);
    expect(uploadSchema.safeParse({ ...upload, content_type: "video/mp4", cover }).success).toBe(true);
  });

  it("counts decoded bytes without the padding", () => {
    expect(base64Bytes("iVBORw0K")).toBe(6);
    expect(base64Bytes("iVBORw==")).toBe(4);
    expect(base64Bytes("iVBORw0=")).toBe(5);
  });
});

import { describe, expect, it } from "vitest";
import {
  adUtm,
  checkPrompt,
  copyNote,
  copyVariantsSchema,
  generateAllowance,
  mediaGeneratorSchema,
  namesCompetitor,
  preScore,
  preScoreBasis,
  rsaCsv,
  withUtm,
  type MediaGeneratorConfig,
  type PastAd,
} from "./ad-drafts.ts";

const api: MediaGeneratorConfig = {
  kind: "api",
  endpoint: "https://media.example.com",
  model: "image-1",
  secret_ref: "MEDIA_GENERATOR_API_KEY",
  monthly_count_cap: 4,
  monthly_paise_cap: 50_000,
  cost_per_generation_paise: 10_000,
};

function history(count: number, campaign = "meta:1"): PastAd[] {
  return Array.from({ length: count }, (_, index) => ({
    campaign: index % 2 === 0 ? campaign : "meta:2",
    matchedReturn: index % 2 === 0 ? 4 : 1,
  }));
}

describe("generateAllowance", () => {
  it("is off for kind none", () => {
    expect(generateAllowance({ kind: "none" }, { count: 0, paise: 0 })).toEqual({ kind: "off" });
  });

  it("allows up to the candidates left under the count and spend caps", () => {
    expect(generateAllowance(api, { count: 0, paise: 0 })).toEqual({ kind: "allowed", candidates: 2 });
    expect(generateAllowance(api, { count: 3, paise: 30_000 })).toEqual({ kind: "allowed", candidates: 1 });
    expect(generateAllowance({ ...api, cost_per_generation_paise: 0 }, { count: 0, paise: 0 })).toEqual({
      kind: "allowed",
      candidates: 2,
    });
  });

  it("says which cap stops generation", () => {
    expect(generateAllowance(api, { count: 4, paise: 40_000 })).toEqual({
      kind: "capped",
      reason: "This client reached its monthly generation cap.",
    });
    expect(generateAllowance(api, { count: 1, paise: 45_000 })).toEqual({
      kind: "capped",
      reason: "This client reached its monthly generation spend cap.",
    });
    expect(generateAllowance({ ...api, monthly_count_cap: 0 }, { count: 0, paise: 0 })).toMatchObject({
      kind: "capped",
    });
  });
});

describe("mediaGeneratorSchema", () => {
  it("needs a tool for mcp and a MEDIA_GENERATOR secret name", () => {
    expect(mediaGeneratorSchema.safeParse({ ...api, kind: "mcp" }).success).toBe(false);
    expect(mediaGeneratorSchema.safeParse({ ...api, kind: "mcp", tool: "generate_image" }).success).toBe(true);
    expect(mediaGeneratorSchema.safeParse({ ...api, secret_ref: "META_TOKEN" }).success).toBe(false);
  });

  it("takes a Runway model only with a length that model makes", () => {
    const rest = { ...api, kind: "runway" as const, model: "veo3.1_fast", endpoint: undefined };
    expect(mediaGeneratorSchema.parse({ ...rest, seconds: 8 })).toMatchObject({
      endpoint: "https://api.dev.runwayml.com",
    });
    const refused = mediaGeneratorSchema.safeParse({ ...rest, seconds: 5 });
    expect(refused.error?.issues[0]?.message).toBe("this model makes videos of 4, 6, 8 seconds");
    expect(mediaGeneratorSchema.safeParse({ ...rest, model: "another", seconds: 8 }).success).toBe(false);
  });

  it("needs https except on the loopback host", () => {
    expect(mediaGeneratorSchema.safeParse({ ...api, endpoint: "http://media.example.com" }).success).toBe(false);
    expect(mediaGeneratorSchema.safeParse({ ...api, endpoint: "http://127.0.0.1:4733/media" }).success).toBe(true);
  });
});

describe("checkPrompt", () => {
  it("passes a plain product prompt", () => {
    expect(checkPrompt("A cotton quilt on a bed in morning light", ["Rival Linen Co"])).toEqual({ kind: "ok" });
  });

  it.each([
    ["A quilt like the ones Rival Linen Co sells", "The prompt names a competitor (Rival Linen Co)."],
    ["A celebrity smiling on a bed", "The prompt asks for a real person's face or likeness."],
    ["Mickey Mouse on a cushion", "The prompt names a copyrighted character or studio."],
    ["Our quilt with a big logo", "The prompt asks for a logo or brand mark."],
  ])("refuses %s", (prompt, reason) => {
    expect(checkPrompt(prompt, ["Rival Linen Co"])).toEqual({ kind: "refused", reason });
  });

  it("matches whole words only", () => {
    expect(checkPrompt("A catalogue page layout", [])).toEqual({ kind: "ok" });
    expect(namesCompetitor("Softer than cosy weave quilts", ["Cosy Weave"])).toBe(true);
    expect(namesCompetitor("A cosy weaver", ["Cosy Weave"])).toBe(false);
  });
});

describe("copy", () => {
  it("notes a long first line and a long headline", () => {
    expect(copyNote("primary_text", `${"a".repeat(126)}\nsecond`)).toMatch(/First line is over 125/);
    expect(copyNote("primary_text", "Short hook\nthen more")).toBeNull();
    expect(copyNote("headline", "h".repeat(41))).toMatch(/over 40/);
    expect(copyNote("description", "d".repeat(100))).toBeNull();
  });

  it("needs 3 to 5 variants of each field", () => {
    const variant = { text: "Soft cotton", note: null };
    const three = [variant, variant, variant];
    expect(copyVariantsSchema.safeParse({ primary_text: three, headline: three, description: three }).success).toBe(
      true,
    );
    expect(
      copyVariantsSchema.safeParse({ primary_text: three.slice(0, 2), headline: three, description: three }).success,
    ).toBe(false);
  });
});

describe("utm", () => {
  it("tags the destination so revenue truth can match its orders", () => {
    const utm = adUtm({ utmCampaign: "zola-king", content: "ad-1" });
    expect(utm).toBe("utm_source=facebook&utm_medium=paid_social&utm_campaign=zola-king&utm_content=ad-1");
    expect(withUtm("https://shop.example.com/p?utm_source=old&size=king", utm)).toBe(
      "https://shop.example.com/p?size=king&utm_source=facebook&utm_medium=paid_social&utm_campaign=zola-king&utm_content=ad-1",
    );
  });
});

describe("preScore", () => {
  const copy = { primaryText: "Soft cotton quilts", headline: "Sleep cooler" };

  it("shows not enough history under 20 matched past ads", () => {
    const score = preScore({ history: history(19), campaign: "meta:1", copy });
    expect(score).toEqual({ kind: "not_enough_history", ads: 19 });
    expect(preScoreBasis(score)).toBe("Not enough history: 19 past ads with matched orders, 20 needed");
  });

  it("scores from the target campaign's matched return and the copy", () => {
    const strong = preScore({ history: history(20), campaign: "meta:1", copy });
    expect(strong).toEqual({ kind: "scored", score: 100, ads: 20, months: 12 });
    expect(preScoreBasis(strong)).toBe("Based on 20 past ads, last 12 months");
    expect(preScore({ history: history(20), campaign: "meta:2", copy })).toMatchObject({ score: 65 });
    expect(
      preScore({ history: history(20), campaign: "meta:9", copy: { ...copy, headline: "h".repeat(41) } }),
    ).toMatchObject({ score: 50 });
  });
});

describe("rsaCsv", () => {
  it("exports headlines and descriptions that fit Google's limits", () => {
    const result = rsaCsv({
      headlines: ["Sleep cooler", "Soft, washed cotton", "Sleep cooler", "h".repeat(31), "King size quilts"],
      descriptions: ['Cotton quilts, "pre-washed"', "Free delivery over ₹999"],
      finalUrl: "https://shop.example.com/p",
    });
    expect(result.kind).toBe("ok");
    const lines = result.kind === "ok" ? result.csv.split("\r\n") : [];
    expect(lines[0]).toMatch(
      /^Campaign,Ad group,Headline 1,.*Headline 15,Description 1,.*Description 4,Final URL,Ad type$/,
    );
    expect(lines[1]).toContain(`Sleep cooler,"Soft, washed cotton",King size quilts,`);
    expect(lines[1]).toContain(`"Cotton quilts, ""pre-washed""",Free delivery over ₹999`);
  });

  it("keeps spreadsheet formulas out of the cells", () => {
    const result = rsaCsv({
      headlines: ["=HYPERLINK(1)", "+Soft", "-Cool"],
      descriptions: ["@Free", "Easy returns"],
      finalUrl: "https://shop.example.com/p",
    });
    const row = result.kind === "ok" ? (result.csv.split("\r\n")[1] ?? "") : "";
    expect(row).toContain(`'=HYPERLINK(1),'+Soft,'-Cool,`);
    expect(row).toContain(`'@Free,Easy returns`);
  });

  it("says what is missing when too few fit", () => {
    expect(rsaCsv({ headlines: ["One", "Two"], descriptions: ["A", "B"], finalUrl: "https://x.example" })).toEqual({
      kind: "short",
      reason:
        "Google needs at least 3 headlines of up to 30 characters and 2 descriptions of up to 90; this draft has 2 and 2.",
    });
  });
});

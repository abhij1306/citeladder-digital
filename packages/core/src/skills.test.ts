import { describe, expect, it } from "vitest";
import {
  capReached,
  capReason,
  DEFAULT_INR_PER_USD,
  inrPerUsdFromEnv,
  reportJson,
  reportMarkdown,
  skillInputValuesSchema,
  usdMicrosToPaise,
} from "./skills.ts";

const inputs = {
  fields: [
    { kind: "campaign" as const, key: "campaign", label: "Campaign", platform: "google" as const },
    { kind: "period_days" as const, key: "period_days", label: "Period (days)", default: 30 },
    { kind: "account" as const, key: "account", label: "Account", platform: "google" as const },
  ],
};

describe("skill inputs", () => {
  it("fills defaults and keeps valid values", () => {
    const parse = skillInputValuesSchema(inputs);
    expect(parse.parse({})).toEqual({ campaign: "all", period_days: 30, account: null });
    expect(parse.parse({ campaign: "google:5000001002", period_days: 7 })).toMatchObject({
      campaign: "google:5000001002",
      period_days: 7,
    });
  });

  it("refuses another platform's campaign, a period out of range and unknown inputs", () => {
    const parse = skillInputValuesSchema(inputs);
    expect(parse.safeParse({ campaign: "meta:120000001001" }).success).toBe(false);
    expect(parse.safeParse({ period_days: 0 }).success).toBe(false);
    expect(parse.safeParse({ product: "x" }).success).toBe(false);
  });
});

describe("skill spend", () => {
  it("converts agent cost in US dollar micros to paise at the configured rate, rounding up", () => {
    expect(usdMicrosToPaise(1_000_000, 90)).toBe(9_000);
    expect(usdMicrosToPaise(1, 90)).toBe(1);
    expect(usdMicrosToPaise(0, 90)).toBe(0);
  });

  it("reads INR_PER_USD with a documented default", () => {
    expect(inrPerUsdFromEnv({})).toBe(DEFAULT_INR_PER_USD);
    expect(inrPerUsdFromEnv({ INR_PER_USD: " " })).toBe(DEFAULT_INR_PER_USD);
    expect(inrPerUsdFromEnv({ INR_PER_USD: "84.5" })).toBe(84.5);
    expect(() => inrPerUsdFromEnv({ INR_PER_USD: "-1" })).toThrow();
  });

  it("blocks at the cap and says why", () => {
    expect(capReached({ spentPaise: 150_000, reservedPaise: 0, capPaise: 150_000 })).toBe(true);
    expect(capReached({ spentPaise: 149_999, reservedPaise: 0, capPaise: 150_000 })).toBe(false);
    expect(capReason({ spentPaise: 150_000, reservedPaise: 0, capPaise: 150_000 })).toContain("daily cap of ₹1,500");
  });

  it("counts what open runs may still spend against the cap", () => {
    const cap = { spentPaise: 149_000, reservedPaise: 9_000, capPaise: 150_000 };
    expect(capReached(cap)).toBe(true);
    expect(capReason(cap)).toContain("runs in progress may use up to ₹90");
  });
});

describe("report text", () => {
  it("reads the report JSON with or without a code fence and refuses other text", () => {
    expect(reportJson('{"answer":"x"}')).toEqual({ answer: "x" });
    expect(reportJson('```json\n{"answer":"x"}\n```\n')).toEqual({ answer: "x" });
    expect(reportJson("Here is my report")).toBeUndefined();
  });
});

describe("report markdown", () => {
  it("renders the answer, findings, raised Actions and caveats, and marks a partial report", () => {
    const markdown = reportMarkdown("Search-term waste", {
      answer: "3 terms had 0 conversions.",
      findings: [{ title: "knitted | bed cover", detail: "₹352.70", evidence: [] }],
      actions_raised: [{ action_id: "00000000-0000-4000-8000-000000000000", fingerprint: "f", title: "Add negatives" }],
      caveats: ["Term-level orders are unknown."],
      partial: true,
    });
    expect(markdown).toContain("# Search-term waste (partial)");
    expect(markdown).toContain("| knitted \\| bed cover | ₹352.70 |");
    expect(markdown).toContain("- Add negatives");
    expect(markdown).toContain("- Term-level orders are unknown.");
  });
});

describe("product, page and month inputs", () => {
  const fields = {
    fields: [
      { kind: "product" as const, key: "product", label: "Product" },
      { kind: "url" as const, key: "url", label: "Product URL" },
      { kind: "month" as const, key: "month", label: "Month" },
    ],
  };

  it("needs a product, and lets the page and month fall back to their defaults", () => {
    const parse = skillInputValuesSchema(fields);
    expect(parse.safeParse({}).success).toBe(false);
    expect(parse.parse({ product: "8000000109" })).toEqual({ product: "8000000109", url: null, month: null });
    expect(parse.parse({ product: "8000000109", url: "https://shop.example/p/zola", month: "2026-11" })).toEqual({
      product: "8000000109",
      url: "https://shop.example/p/zola",
      month: "2026-11",
    });
  });

  it("refuses a page that is not a web address and a month that does not exist", () => {
    const parse = skillInputValuesSchema(fields);
    expect(parse.safeParse({ product: "1", url: "javascript:alert(1)" }).success).toBe(false);
    expect(parse.safeParse({ product: "1", month: "2026-13" }).success).toBe(false);
  });
});

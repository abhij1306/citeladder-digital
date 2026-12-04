import { describe, expect, it } from "vitest";
import { isAiAssistantDomain } from "./ai-domains.ts";
import { CHECK_DEFAULTS, thresholdsFor } from "./checks.ts";
import { CHECK_KEYS, clientSlugSchema } from "./domain.ts";
import { ABSENCE_WORDS, display } from "./format.ts";
import { createLogger } from "./log.ts";
import { formatInr } from "./money.ts";

describe("AI assistant domains", () => {
  it.each(["chatgpt.com", "https://www.perplexity.ai/search?q=1", "gemini.google.com", "Claude.ai."])(
    "recognises %s",
    (referrer) => {
      expect(isAiAssistantDomain(referrer)).toBe(true);
    },
  );

  it.each(["google.com", "notchatgpt.com", "https://example.com/?ref=claude.ai", "", "http://["])(
    "does not count %s",
    (referrer) => {
      expect(isAiAssistantDomain(referrer)).toBe(false);
    },
  );
});

describe("client slugs", () => {
  it.each(["demo_home_textiles", "ab", "a".repeat(32)])("accepts %s", (slug) => {
    expect(clientSlugSchema.safeParse(slug).success).toBe(true);
  });

  it.each(["a", "a".repeat(33), "Demo", "demo-home", "demo home"])("rejects %s", (slug) => {
    expect(clientSlugSchema.safeParse(slug).success).toBe(false);
  });
});

describe("check defaults", () => {
  it("defines a schedule and budget for every check", () => {
    expect(Object.keys(CHECK_DEFAULTS).sort()).toEqual([...CHECK_KEYS].sort());
    expect(CHECK_DEFAULTS.budget_anomalies.tokenBudget).toBe(30_000);
    expect(CHECK_DEFAULTS.revenue_truth).toMatchObject({ scheduleCron: "0 6 * * 1", tokenBudget: 150_000 });
  });

  it("fills thresholds a client row predates from the defaults and keeps the client's own values", () => {
    expect(thresholdsFor("paid_vs_ai_answers", { organic_rank: 2 })).toEqual({
      organic_rank: 2,
      named_mention_pct: 40,
      weak_mention_pct: 10,
      visibility_weeks: 4,
    });
  });
});

describe("display", () => {
  it("keeps unknown as a tagged absence", () => {
    expect(display<number>(null, { format: formatInr, whenNull: "not_measured" })).toEqual({
      kind: "absent",
      reason: "not_measured",
    });
    expect(ABSENCE_WORDS.not_measured).toBe("not measured");
  });

  it("shows a real zero", () => {
    expect(display(0, { format: formatInr, whenNull: "not_measured" })).toEqual({ kind: "shown", text: "₹0" });
  });
});

describe("logger", () => {
  it("writes one JSON line per event", () => {
    const lines: string[] = [];
    createLogger("db", (line) => lines.push(line)).info("migrated", { files: 1 });
    expect(JSON.parse(lines[0] ?? "{}")).toMatchObject({ level: "info", name: "db", message: "migrated", files: 1 });
  });
});

import { describe, expect, it } from "vitest";
import { leadFormStatus } from "./lead-forms";

const TZ = "Asia/Kolkata";
const enabledAt = new Date("2026-12-20T05:00:00Z");
const both = ["meta", "google"] as const;

describe("leadFormStatus", () => {
  it("says what to connect, that it is off, that the first read is coming, and when it last read", () => {
    const text = (setup: Parameters<typeof leadFormStatus>[0]) => leadFormStatus(setup, TZ).text;
    expect(text({ platforms: [], sync: null })).toContain("Connect Meta or Google Ads");
    expect(text({ platforms: both, sync: null })).toBe("Off. Meta and Google Ads can be read once this is on.");
    expect(text({ platforms: ["meta"], sync: { enabledAt, readAt: null, note: null } })).toContain("within the hour");
    expect(text({ platforms: ["google"], sync: { enabledAt, readAt: enabledAt, note: null } })).toMatch(
      /^On\. Google Ads last read .*10:30/,
    );
  });

  it("shows the reason when the last read did not finish", () => {
    const sync = { enabledAt, readAt: enabledAt, note: "Meta lead forms were not read: Meta refused access" };
    expect(leadFormStatus({ platforms: both, sync }, TZ)).toEqual({
      tone: "problem",
      text: "Meta lead forms were not read: Meta refused access.",
    });
  });
});

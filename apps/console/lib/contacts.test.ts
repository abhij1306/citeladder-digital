import { describe, expect, it } from "vitest";
import { contactLabel, optedIn, shareOf, shortDate } from "./contacts";

describe("contact display", () => {
  it("labels hashed contacts without personal data and states shares and consent", () => {
    expect(contactLabel("0000ffff".padEnd(64, "a"))).toBe("Customer 75535");
    expect(shareOf(12_900, 18_420)).toBe("70% of contacts");
    expect(shareOf(0, 0)).toBeNull();
    expect(optedIn({ emailOptIn: true, waOptIn: true })).toBe("Email, WhatsApp");
    expect(optedIn({ emailOptIn: false, waOptIn: false })).toBe("None");
    expect(shortDate(new Date("2026-11-27T20:00:00Z"), "Asia/Kolkata")).toBe("28 Nov");
  });
});

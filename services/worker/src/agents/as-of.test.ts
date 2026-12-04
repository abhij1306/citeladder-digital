import { describe, expect, it } from "vitest";
import { asOfFrom } from "./as-of.ts";

const TZ = "Asia/Kolkata";
const NOW = new Date("2026-12-04T09:00:00Z");

describe("as_of for a check run", () => {
  it("is today when no ad data has loaded", () => {
    expect(asOfFrom([], { now: NOW, timeZone: TZ })).toBe("2026-12-04");
  });

  it("skips a day whose data was loaded before it ended in the client's time zone", () => {
    const partial = { lastDay: "2026-12-03", extractedAt: new Date("2026-12-03T17:30:00Z") };
    expect(asOfFrom([partial], { now: NOW, timeZone: TZ })).toBe("2026-12-03");
    const complete = { lastDay: "2026-12-04", extractedAt: new Date("2026-12-03T22:30:00Z") };
    expect(asOfFrom([complete], { now: NOW, timeZone: TZ })).toBe("2026-12-04");
  });

  it("follows the platform whose data is oldest and never passes today", () => {
    const meta = { lastDay: "2026-11-30", extractedAt: new Date("2026-12-04T01:00:00Z") };
    const google = { lastDay: "2026-12-02", extractedAt: null };
    expect(asOfFrom([meta, google], { now: NOW, timeZone: TZ })).toBe("2026-12-01");
    expect(asOfFrom([{ lastDay: "2026-12-09", extractedAt: null }], { now: NOW, timeZone: TZ })).toBe("2026-12-04");
  });
});

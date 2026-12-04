import { describe, expect, it } from "vitest";
import {
  DEFAULT_TIMEZONE,
  addDays,
  formatLocalDate,
  formatLocalDateTime,
  isTimeZone,
  localDate,
  periodRange,
  periodSchema,
  timeZoneSchema,
  zonedInstant,
  zonedMidnight,
} from "./time.ts";

describe("time zones", () => {
  it("accepts IANA zones and rejects others", () => {
    expect(isTimeZone(DEFAULT_TIMEZONE)).toBe(true);
    expect(isTimeZone("Mars/Olympus")).toBe(false);
    expect(timeZoneSchema.safeParse("Europe/London").success).toBe(true);
  });
});

describe("local dates", () => {
  it("reads the calendar date in the client's zone", () => {
    const instant = new Date("2026-11-30T19:00:00.000Z");
    expect(localDate(instant, DEFAULT_TIMEZONE)).toBe("2026-12-01");
    expect(localDate(instant, "UTC")).toBe("2026-11-30");
  });

  it("finds local midnight as a UTC instant", () => {
    expect(zonedMidnight("2026-11-01", DEFAULT_TIMEZONE).toISOString()).toBe("2026-10-31T18:30:00.000Z");
    expect(zonedMidnight("2026-07-01", "America/New_York").toISOString()).toBe("2026-07-01T04:00:00.000Z");
    expect(zonedMidnight("2026-03-08", "America/New_York").toISOString()).toBe("2026-03-08T05:00:00.000Z");
  });

  it("starts a day at its first instant when DST skips midnight", () => {
    expect(zonedMidnight("2026-09-06", "America/Santiago").toISOString()).toBe("2026-09-06T04:00:00.000Z");
    expect(localDate(zonedMidnight("2026-09-06", "America/Santiago"), "America/Santiago")).toBe("2026-09-06");
    expect(zonedMidnight("2011-12-30", "Pacific/Apia").toISOString()).toBe("2011-12-30T10:00:00.000Z");
  });

  it("turns a local wall time into an instant, using the offset in force at that time", () => {
    expect(zonedInstant("2026-12-08", 600, DEFAULT_TIMEZONE)?.toISOString()).toBe("2026-12-08T04:30:00.000Z");
    expect(zonedInstant("2026-03-08", 600, "America/New_York")?.toISOString()).toBe("2026-03-08T14:00:00.000Z");
    expect(zonedInstant("2026-11-01", 90, "America/New_York")?.toISOString()).toBe("2026-11-01T05:30:00.000Z");
    expect(zonedInstant("2026-03-08", 150, "America/New_York")).toBeNull();
  });

  it("adds days across month and year ends", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });

  it("rejects malformed dates", () => {
    expect(() => addDays("2026-13-01", 1)).toThrow();
  });
});

describe("periodRange", () => {
  it("bounds a month in the client's zone, end exclusive", () => {
    expect(periodRange({ kind: "month", month: "2026-11" }, DEFAULT_TIMEZONE)).toEqual({
      from: "2026-11-01",
      to: "2026-11-30",
      start: new Date("2026-10-31T18:30:00.000Z"),
      end: new Date("2026-11-30T18:30:00.000Z"),
    });
  });

  it("bounds December into the next year", () => {
    const range = periodRange({ kind: "month", month: "2026-12" }, "UTC");
    expect(range.to).toBe("2026-12-31");
    expect(range.end.toISOString()).toBe("2027-01-01T00:00:00.000Z");
  });

  it("bounds the last N days through a date", () => {
    expect(periodRange({ kind: "days", days: 7, through: "2026-11-30" }, DEFAULT_TIMEZONE)).toEqual({
      from: "2026-11-24",
      to: "2026-11-30",
      start: new Date("2026-11-23T18:30:00.000Z"),
      end: new Date("2026-11-30T18:30:00.000Z"),
    });
  });

  it("parses periods at the boundary", () => {
    expect(periodSchema.safeParse({ kind: "month", month: "2026-13" }).success).toBe(false);
    expect(periodSchema.safeParse({ kind: "days", days: 0, through: "2026-11-30" }).success).toBe(false);
    expect(periodSchema.parse({ kind: "days", days: 30, through: "2026-11-30" })).toEqual({
      kind: "days",
      days: 30,
      through: "2026-11-30",
    });
  });
});

describe("display formats", () => {
  it("formats a local date", () => {
    expect(formatLocalDate("2026-11-04")).toBe("4 Nov 2026");
  });

  it("formats an instant in the client's zone", () => {
    expect(formatLocalDateTime(new Date("2026-12-04T09:22:00.000Z"), DEFAULT_TIMEZONE)).toBe("4 Dec 2026, 14:52");
  });
});

import { describe, expect, it } from "vitest";
import { auditLook, checkedOn, pagePath } from "./page-audits";

const report = {
  finalUrl: "https://shop.example/p",
  businessModel: "ecommerce",
  title: null,
  responseMs: 1,
  htmlBytes: 1,
  notChecked: [{ area: "forms", reason: "The page shows no form." }],
} as const;
const whole = { ...report, notChecked: [...report.notChecked] };
const partial = { ...report, notChecked: [{ area: "message" as const, reason: "Drawn by scripts." }] };
const none = { high: 0, medium: 0, low: 0 };

describe("page audit labels", () => {
  it("never calls an unread page clean", () => {
    expect(auditLook({ status: "failed", report: null }, none).text).toBe("Not checked");
    expect(auditLook({ status: "running", report: null }, none).text).toBe("Checking");
    expect(auditLook({ status: "done", report: whole }, none).text).toBe("No problems found");
    expect(auditLook({ status: "done", report: partial }, none).text).toBe("Partly checked");
  });

  it("puts what to fix first ahead of the rest", () => {
    expect(auditLook({ status: "done", report: partial }, { high: 2, medium: 3, low: 1 }).text).toBe("2 to fix first");
    expect(auditLook({ status: "done", report: whole }, { high: 0, medium: 3, low: 1 }).text).toBe("Nothing urgent");
  });

  it("shows the path and the client's own day", () => {
    expect(pagePath("https://shop.example/p?a=1")).toBe("/p?a=1");
    expect(checkedOn(new Date("2026-12-04T20:00:00Z"), "Asia/Kolkata")).toContain("5 Dec");
  });
});

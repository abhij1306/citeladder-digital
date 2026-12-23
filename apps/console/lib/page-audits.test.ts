import { describe, expect, it } from "vitest";
import { auditLook, checkedOn, pagePath } from "./page-audits";

const none = { high: 0, medium: 0, low: 0 };

describe("page audit labels", () => {
  it("never calls an unread page clean", () => {
    expect(auditLook({ status: "failed" }, none).text).toBe("Not checked");
    expect(auditLook({ status: "running" }, none).text).toBe("Checking");
    expect(auditLook({ status: "done" }, none).text).toBe("No problems found");
  });

  it("puts what to fix first ahead of the rest", () => {
    expect(auditLook({ status: "done" }, { high: 2, medium: 3, low: 1 }).text).toBe("2 to fix first");
    expect(auditLook({ status: "done" }, { high: 0, medium: 3, low: 1 }).text).toBe("Nothing urgent");
  });

  it("shows the path and the client's own day", () => {
    expect(pagePath("https://shop.example/p?a=1")).toBe("/p?a=1");
    expect(checkedOn(new Date("2026-12-04T20:00:00Z"), "Asia/Kolkata")).toContain("5 Dec");
  });
});

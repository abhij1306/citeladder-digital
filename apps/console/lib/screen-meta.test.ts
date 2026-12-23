import { DEMO_CLIENT_SLUG } from "@citeladder/core";
import { describe, expect, it } from "vitest";
import { screenMeta } from "./screen-meta";

describe("screenMeta", () => {
  it("marks the demo client's numbers as sample data on every screen", () => {
    expect(screenMeta(DEMO_CLIENT_SLUG, "1–30 Nov 2026")).toBe("1–30 Nov 2026 · Sample data");
    expect(screenMeta(DEMO_CLIENT_SLUG)).toBe("Sample data");
  });

  it("adds nothing for a real client", () => {
    expect(screenMeta("acme", "1–30 Nov 2026")).toBe("1–30 Nov 2026");
    expect(screenMeta("acme")).toBeUndefined();
  });
});

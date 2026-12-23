import { DEMO_CLIENT_SLUG, DEMO_LEAD_CLIENT_SLUG } from "@citeladder/core";
import { describe, expect, it } from "vitest";
import { screenMeta } from "./screen-meta";

describe("screenMeta", () => {
  it("marks the demo clients' numbers as sample data on every screen", () => {
    expect(screenMeta({ id: DEMO_CLIENT_SLUG }, "1–30 Nov 2026")).toBe("1–30 Nov 2026 · Sample data");
    expect(screenMeta({ id: DEMO_CLIENT_SLUG })).toBe("Sample data");
    expect(screenMeta({ id: DEMO_LEAD_CLIENT_SLUG })).toBe("Sample data");
  });

  it("adds nothing for a real client", () => {
    expect(screenMeta({ id: "acme" }, "1–30 Nov 2026")).toBe("1–30 Nov 2026");
    expect(screenMeta({ id: "acme" })).toBeUndefined();
  });
});

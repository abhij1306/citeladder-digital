import { describe, expect, it } from "vitest";
import { landingPath, OTHER_PAGES, PAGE_NOT_SET } from "./landing-events.ts";

describe("landing page paths", () => {
  it("drops the query, the fragment and the trailing slash", () => {
    expect(landingPath("/products/kelp/?utm_source=meta#top")).toBe("/products/kelp");
    expect(landingPath("/")).toBe("/");
    expect(landingPath("//")).toBe("/");
    expect(landingPath("/promo//")).toBe("/promo");
    expect(landingPath(landingPath("/promo//?a=1"))).toBe("/promo");
  });

  it("keeps the analytics placeholders and folds over-long paths into the rest", () => {
    expect(landingPath("")).toBe(PAGE_NOT_SET);
    expect(landingPath("(not set)")).toBe(PAGE_NOT_SET);
    expect(landingPath(`/${"a".repeat(2_000)}`)).toBe(OTHER_PAGES);
  });
});

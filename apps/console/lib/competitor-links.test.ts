import { describe, expect, it } from "vitest";
import { googleAdsUrl, metaAdLibraryUrl } from "./competitor-links";

describe("links to a competitor's live ads", () => {
  it("opens the page's ads when the page id is known, else searches the name", () => {
    const page = new URL(metaAdLibraryUrl({ name: "Rival & Co", fbPageId: "300000000001" }));
    expect(page.searchParams.get("view_all_page_id")).toBe("300000000001");
    expect(page.searchParams.has("q")).toBe(false);
    const search = new URL(metaAdLibraryUrl({ name: "Rival & Co", fbPageId: null }));
    expect(search.searchParams.get("q")).toBe("Rival & Co");
    expect(search.searchParams.has("view_all_page_id")).toBe(false);
  });

  it("opens Google's ads for the site's domain, and nothing without a site", () => {
    expect(googleAdsUrl({ website: "https://www.rival.in" })).toBe(
      "https://adstransparency.google.com/?region=anywhere&domain=rival.in",
    );
    expect(googleAdsUrl({ website: null })).toBeNull();
  });
});

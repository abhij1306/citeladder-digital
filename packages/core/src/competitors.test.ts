import { describe, expect, it } from "vitest";
import { adLibraryIdFrom, competitorProfileSchema, facebookPageIdFrom, instagramHandleFrom } from "./competitors.ts";

describe("competitor profile", () => {
  it.each([
    ["300000000001", "300000000001"],
    ["https://www.facebook.com/ads/library/?country=IN&view_all_page_id=300000000001", "300000000001"],
    ["facebook.com/profile.php?id=300000000001", "300000000001"],
    ["https://www.facebook.com/rivallinen", null],
    ["https://www.facebook.com/ads/library/?id=790000000001", null],
    ["https://facebook.com.example/?view_all_page_id=300000000001", null],
  ])("reads the page id in %s", (text, id) => {
    expect(facebookPageIdFrom(text)).toBe(id);
  });

  it.each([
    ["@RivalLinen", "rivallinen"],
    ["https://www.instagram.com/rival.linen/?hl=en", "rival.linen"],
    ["https://www.instagram.com/p/ABC123/", null],
    ["https://www.instagram.com/stories/rival/", null],
    ["https://example.com/rival", null],
    ["rival linen", null],
  ])("reads the Instagram handle in %s", (text, handle) => {
    expect(instagramHandleFrom(text)).toBe(handle);
  });

  it("reads an ad's library id only from Ad Library links", () => {
    expect(adLibraryIdFrom("https://www.facebook.com/ads/library/?id=790000000001")).toBe("790000000001");
    expect(adLibraryIdFrom("https://www.facebook.com/profile.php?id=790000000001")).toBeNull();
    expect(adLibraryIdFrom("https://example.com/ads/library/?id=790000000001")).toBeNull();
  });

  it("needs only a name and keeps the site's origin", () => {
    expect(competitorProfileSchema.parse({ name: " Rival ", facebookPage: "", instagram: " ", website: "" })).toEqual({
      name: "Rival",
      fbPageId: null,
      igHandle: null,
      website: null,
    });
    expect(
      competitorProfileSchema.parse({ name: "Rival", facebookPage: "", instagram: "", website: "rival.in/shop?a=1" })
        .website,
    ).toBe("https://rival.in");
  });

  it("names every field it cannot read", () => {
    const parsed = competitorProfileSchema.safeParse({
      name: "",
      facebookPage: "https://www.facebook.com/rival",
      instagram: "not a handle",
      website: "javascript:alert(1)",
    });
    expect(parsed.error?.issues.map((issue) => issue.path[0])).toEqual([
      "name",
      "facebookPage",
      "instagram",
      "website",
    ]);
  });
});

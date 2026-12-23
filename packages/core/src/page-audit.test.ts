import { describe, expect, it } from "vitest";
import { auditableUrl, newClientSiteSchema, newPageAuditSchema } from "./page-audit.ts";

describe("auditableUrl", () => {
  it.each([
    ["shop.example/p?a=1#top", "https://shop.example/p?a=1"],
    [" HTTPS://Shop.Example/ ", "https://shop.example/"],
    ["http://shop.example", "http://shop.example/"],
  ])("reads %s", (typed, url) => {
    expect(auditableUrl(typed)?.href).toBe(url);
  });

  it.each([
    "",
    "ftp://shop.example/",
    "javascript:alert(1)",
    "https://user:pass@shop.example/",
    "https://shop.example:8443/",
    "http://127.0.0.1/",
    "http://0x7f.1/",
    "http://[::1]/",
    "http://localhost/",
    "http://redis/",
    "http://console.internal/",
    `https://shop.example/${"a".repeat(2_100)}`,
    `https://shop.example/${"é".repeat(400)}`,
  ])("refuses %s", (typed) => {
    expect(auditableUrl(typed)).toBeNull();
  });
});

describe("page audit requests", () => {
  it("normalises the page and the site", () => {
    expect(newPageAuditSchema.parse({ url: "shop.example/p" })).toEqual({ url: "https://shop.example/p" });
    expect(newClientSiteSchema.parse({ host: "https://www.Shop.example/any" })).toEqual({ host: "shop.example" });
    expect(newPageAuditSchema.safeParse({ url: "http://10.0.0.1/" }).success).toBe(false);
  });
});

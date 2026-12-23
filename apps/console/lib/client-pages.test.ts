import { describe, expect, it } from "vitest";
import { showsPage } from "./client-pages";

describe("showsPage", () => {
  it.each([
    ["ecommerce", "leads", false],
    ["ecommerce", "products", true],
    ["ecommerce", "marketplaces", true],
    ["lead_gen", "leads", true],
    ["lead_gen", "products", false],
    ["lead_gen", "marketplaces", false],
    ["lead_gen", "contacts", false],
    ["lead_gen", "flows", false],
    ["lead_gen", "creators", false],
    ["lead_gen", "campaigns", true],
    ["ecommerce", "contacts", true],
    ["ecommerce", "flows", true],
    ["lead_gen", "", true],
  ] as const)("a %s client's page '%s' is shown: %s", (model, path, shown) => {
    expect(showsPage(model, path)).toBe(shown);
  });
});

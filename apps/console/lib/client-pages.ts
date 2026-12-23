import type { BusinessModel } from "@citeladder/core";

const HIDDEN_PAGES: Readonly<Record<BusinessModel, ReadonlySet<string>>> = {
  ecommerce: new Set(["leads"]),
  lead_gen: new Set(["products", "marketplaces", "contacts", "flows", "creators"]),
};

export function showsPage(model: BusinessModel, path: string): boolean {
  return !HIDDEN_PAGES[model].has(path);
}

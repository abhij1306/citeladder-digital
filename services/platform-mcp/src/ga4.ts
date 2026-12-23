import { ga4FromEnv, runReport, type Ga4Target } from "@citeladder/adapters/ga4";
import type { ToolWindow } from "@citeladder/core";
import { definePlatform } from "./host.ts";

async function report(
  target: Ga4Target,
  input: { readonly window: ToolWindow; readonly limit: number; readonly dimensions: readonly string[] },
) {
  const read = await runReport(target, { ...input, metrics: ["sessions", "ecommercePurchases"] });
  const rows = read.rows
    .map((row) => ({ keys: row.keys, sessions: row.values[0] ?? 0, ecommerce_purchases: row.values[1] ?? 0 }))
    .toSorted((a, b) => b.sessions - a.sessions);
  return { rows, total_rows: read.total, truncated: read.total > input.limit };
}

export const ga4Platform = definePlatform<Ga4Target>({
  kind: "ga4",
  label: "GA4",
  connect: ga4FromEnv,
  register: (register) => {
    register("ga4.sessions_by_source", async (target, input) => {
      const read = await report(target, {
        window: input,
        limit: input.limit,
        dimensions: ["sessionSource", "sessionMedium"],
      });
      const sources = read.rows.slice(0, input.limit).map(({ keys, ...metrics }) => ({
        source: keys[0] ?? null,
        medium: keys[1] ?? null,
        ...metrics,
      }));
      return { sources, total_rows: read.total_rows, truncated: read.truncated };
    });

    register("ga4.landing_pages", async (target, input) => {
      const read = await report(target, { window: input, limit: input.limit, dimensions: ["landingPage"] });
      const pages = read.rows
        .slice(0, input.limit)
        .map(({ keys, ...metrics }) => ({ landing_page: keys[0] ?? null, ...metrics }));
      return { landing_pages: pages, total_rows: read.total_rows, truncated: read.truncated };
    });
  },
});

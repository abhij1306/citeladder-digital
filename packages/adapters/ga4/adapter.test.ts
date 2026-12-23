import { LIMITS } from "@citeladder/core";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { landingPageEvents, withRemainder, type LandingRow } from "./adapter.ts";

const row = (values: Partial<LandingRow>): LandingRow => ({
  date: "2026-11-01",
  landingPage: "/",
  device: "mobile",
  event: "session",
  sessions: 1,
  ...values,
});

describe("GA4 landing page events", () => {
  it("keeps the site total when small pages did not fit the read", () => {
    const pages = [row({ sessions: 60 }), row({ landingPage: "/a", sessions: 30 })];
    const totals = [row({ landingPage: "(other)", sessions: 100 }), row({ device: "desktop", sessions: 7 })];
    const rows = withRemainder(pages, totals);
    expect(rows.reduce((sum, entry) => sum + entry.sessions, 0)).toBe(107);
    expect(rows.filter((entry) => entry.landingPage === "(other)").map((entry) => entry.sessions)).toEqual([10, 7]);
  });

  it("folds unknown devices and joins paths that differ only by a trailing slash", async () => {
    const bodySchema = z.object({ dimensions: z.array(z.object({ name: z.string() })), limit: z.number() });
    const target = {
      propertyId: "1",
      http: () =>
        Promise.resolve({
          engine: "ga4" as const,
          baseUrl: "http://ga4.test",
          headers: {},
          retry: { attempts: 1, baseDelayMs: 0, sleep: () => Promise.resolve() },
          logger: { info: () => undefined, warn: () => undefined, error: () => undefined },
          timeoutMs: 1_000,
          fetch: (_url: string, init?: RequestInit) => {
            const body = bodySchema.parse(JSON.parse(z.string().parse(init?.body)));
            expect(body.limit).toBe(LIMITS.ga4PageRows);
            const cells = new Map([
              ["date", "20261101"],
              ["deviceCategory", "smart tv"],
              ["eventName", "purchase"],
            ]);
            const rows = ["/sale", "/sale/"].map((path) => ({
              dimensionValues: body.dimensions.map(({ name }) => ({ value: cells.get(name) ?? path })),
              metricValues: [{ value: "4" }],
            }));
            return Promise.resolve(Response.json({ rows, rowCount: 2 }));
          },
        }),
    };
    const read = await landingPageEvents(target, { start_date: "2026-11-01", end_date: "2026-11-01" });
    expect(read.rows).toEqual([
      row({ landingPage: "/sale", device: "other", sessions: 8 }),
      row({ landingPage: "/sale", device: "other", event: "purchase", sessions: 8 }),
    ]);
  });
});

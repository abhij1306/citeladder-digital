import { LIMITS } from "@citeladder/core";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { landingDayTotals, landingPageEvents, type LandingRow } from "./adapter.ts";

const row = (values: Partial<LandingRow>): LandingRow => ({
  date: "2026-11-01",
  landingPage: "/",
  device: "mobile",
  event: "session",
  sessions: 1,
  ...values,
});

const bodySchema = z.object({ dimensions: z.array(z.object({ name: z.string() })), limit: z.number() });

function targetWith(pages: readonly string[], rowCount: (dimensions: readonly string[]) => number) {
  return {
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
          const names = body.dimensions.map(({ name }) => name);
          const cells = new Map([
            ["date", "20261101"],
            ["deviceCategory", "smart tv"],
            ["eventName", "purchase"],
          ]);
          const rows = pages.map((path) => ({
            dimensionValues: names.map((name) => ({ value: cells.get(name) ?? path })),
            metricValues: [{ value: "4" }],
          }));
          return Promise.resolve(Response.json({ rows, rowCount: rowCount(names) }));
        },
      }),
  };
}

describe("GA4 landing page events", () => {
  it("folds unknown devices and joins paths that differ only by a trailing slash", async () => {
    const target = targetWith(["/sale", "/sale/"], () => 2);
    const read = await landingPageEvents(target, { start_date: "2026-11-01", end_date: "2026-11-01" });
    expect(read).toMatchObject({
      kind: "rows",
      rows: [
        row({ landingPage: "/sale", device: "other", sessions: 8 }),
        row({ landingPage: "/sale", device: "other", event: "purchase", sessions: 8 }),
      ],
    });
  });

  it("gives no page rows at all when either report is too large, so no page loses its purchases", async () => {
    const tooMany = (names: readonly string[]) =>
      names.includes("eventName") && names.includes("landingPage") ? LIMITS.ga4PullRows + 1 : 1;
    const target = targetWith(["/sale"], tooMany);
    const window = { start_date: "2026-11-01", end_date: "2026-11-01" };
    expect(await landingPageEvents(target, window)).toEqual({ kind: "too_large" });
    expect(await landingDayTotals(target, "2026-11-01")).toMatchObject({
      kind: "rows",
      rows: [
        row({ landingPage: "(other)", device: "other", sessions: 4 }),
        row({ landingPage: "(other)", device: "other", event: "purchase", sessions: 4 }),
      ],
    });
  });
});

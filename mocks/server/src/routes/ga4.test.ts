import { describe, expect, it } from "vitest";
import { z } from "zod";
import { AUTH, mockApp } from "../testing.ts";

const report = "/ga4/v1beta/properties/300000001:runReport";

function request(json: unknown) {
  return { headers: AUTH.bearer, json };
}

describe("GA4 data API mock", () => {
  it("orders rows by a metric before the limit", async () => {
    const { send } = mockApp();
    const { body } = await send(
      report,
      request({
        dateRanges: [{ startDate: "2026-11-01", endDate: "2026-11-30" }],
        dimensions: [{ name: "landingPage" }],
        metrics: [{ name: "sessions" }],
        orderBys: [{ metric: { metricName: "sessions" }, desc: true }],
        limit: 3,
      }),
    );
    const sessions = z
      .object({ rows: z.array(z.object({ metricValues: z.array(z.object({ value: z.coerce.number() })) })) })
      .parse(body)
      .rows.map((row) => row.metricValues[0]?.value ?? 0);
    expect(sessions).toHaveLength(3);
    expect(sessions).toEqual(sessions.toSorted((a, b) => b - a));
  });

  it("reports sessions by source and landing page per day", async () => {
    const { send } = mockApp();
    const { body } = await send(
      report,
      request({
        dateRanges: [{ startDate: "2026-11-02", endDate: "2026-11-02" }],
        dimensions: [{ name: "date" }, { name: "sessionSource" }, { name: "landingPage" }],
        metrics: [{ name: "sessions" }, { name: "ecommercePurchases" }],
        limit: "2",
      }),
    );
    expect(body).toEqual({
      dimensionHeaders: [{ name: "date" }, { name: "sessionSource" }, { name: "landingPage" }],
      metricHeaders: [
        { name: "sessions", type: "TYPE_INTEGER" },
        { name: "ecommercePurchases", type: "TYPE_INTEGER" },
      ],
      rows: [
        {
          dimensionValues: [{ value: "20261102" }, { value: "chatgpt.com" }, { value: "/" }],
          metricValues: [{ value: "14" }, { value: "1" }],
        },
        {
          dimensionValues: [
            { value: "20261102" },
            { value: "facebook" },
            { value: "/products/melange-king-bed-cover-set" },
          ],
          metricValues: [{ value: "310" }, { value: "2" }],
        },
      ],
      rowCount: 4,
      metadata: { currencyCode: "INR", timeZone: "Asia/Kolkata" },
      kind: "analyticsData#runReport",
    });
  });

  it("sums over the range for the selected dimensions and resolves relative dates", async () => {
    const { send } = mockApp();
    const { body } = await send(
      report,
      request({
        dateRanges: [{ startDate: "30daysAgo", endDate: "yesterday" }],
        dimensions: [{ name: "sessionSourceMedium" }],
        metrics: [{ name: "sessions" }],
      }),
    );
    expect(body).toMatchObject({
      rows: [
        { dimensionValues: [{ value: "chatgpt.com / referral" }], metricValues: [{ value: "28" }] },
        { dimensionValues: [{ value: "facebook / paid_social" }], metricValues: [{ value: "620" }] },
        { dimensionValues: [{ value: "google / organic" }], metricValues: [{ value: "440" }] },
        { dimensionValues: [{ value: "perplexity.ai / referral" }], metricValues: [{ value: "10" }] },
      ],
    });
  });

  it("resolves today in the property time zone, not UTC", async () => {
    const { send } = mockApp({ store: { clock: () => new Date("2026-11-02T20:00:00Z") } });
    const { body } = await send(
      report,
      request({ dateRanges: [{ startDate: "yesterday", endDate: "yesterday" }], metrics: [{ name: "sessions" }] }),
    );
    expect(body).toMatchObject({ rows: [{ metricValues: [{ value: "549" }] }], rowCount: 1 });
  });

  it("keeps rowCount when the offset is past the last row", async () => {
    const { send } = mockApp();
    const { body } = await send(
      report,
      request({
        dateRanges: [{ startDate: "2026-11-01", endDate: "2026-11-30" }],
        dimensions: [{ name: "sessionSource" }],
        metrics: [{ name: "sessions" }],
        offset: 10,
      }),
    );
    expect(body).not.toHaveProperty("rows");
    expect(body).toMatchObject({ rowCount: 4 });
  });

  it("omits rows for an empty window and rejects unknown fields and properties", async () => {
    const { send } = mockApp();
    const empty = await send(
      report,
      request({ dateRanges: [{ startDate: "2025-01-01", endDate: "2025-01-31" }], metrics: [{ name: "sessions" }] }),
    );
    const unknown = await send(
      report,
      request({ dateRanges: [{ startDate: "today", endDate: "today" }], metrics: [{ name: "sessionSource" }] }),
    );
    const other = await send(
      "/ga4/v1beta/properties/1:runReport",
      request({ dateRanges: [{ startDate: "today", endDate: "today" }], metrics: [{ name: "sessions" }] }),
    );
    expect(empty.body).not.toHaveProperty("rows");
    expect(unknown.status).toBe(400);
    expect(unknown.body).toMatchObject({ error: { status: "INVALID_ARGUMENT" } });
    expect(other.status).toBe(403);
  });

  it("answers 404 for an unsupported version or a malformed method", async () => {
    const { send } = mockApp();
    const body = request({ dateRanges: [{ startDate: "today", endDate: "today" }], metrics: [{ name: "sessions" }] });
    expect((await send("/ga4/v9/properties/300000001:runReport", body)).status).toBe(404);
    expect((await send("/ga4/v1beta/properties/300000001:runReport:extra", body)).status).toBe(404);
  });
});

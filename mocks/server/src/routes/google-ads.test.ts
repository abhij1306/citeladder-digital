import { describe, expect, it } from "vitest";
import { z } from "zod";
import { AUTH, mockApp } from "../testing.ts";

const search = "/google-ads/v26/customers/1234567890/googleAds:search";

function query(text: string) {
  return { headers: AUTH.google, json: { query: text } };
}

describe("google ads search mock", () => {
  it("returns the rest of a long answer with a page token", async () => {
    const text =
      "SELECT campaign.id, segments.date, metrics.clicks FROM campaign WHERE segments.date BETWEEN '2026-11-01' AND '2026-11-30'";
    const whole = await mockApp().send(search, query(text));
    const { send } = mockApp({ app: { googlePageRows: 3 } });
    const pageSchema = z.object({ results: z.array(z.unknown()), nextPageToken: z.string().optional() });
    const read = async (pageToken?: string): Promise<unknown[]> => {
      const answer = await send(search, { headers: AUTH.google, json: { query: text, pageToken } });
      const page = pageSchema.parse(answer.body);
      return page.nextPageToken === undefined ? page.results : [...page.results, ...(await read(page.nextPageToken))];
    };
    const rows = await read();
    expect(rows.length).toBeGreaterThan(3);
    expect(rows).toEqual(pageSchema.parse(whole.body).results);
  });

  it("returns campaign metrics by day in camelCase with int64 as strings", async () => {
    const { send } = mockApp();
    const { body } = await send(
      search,
      query(
        "SELECT campaign.id, campaign.name, segments.date, metrics.cost_micros, metrics.clicks, metrics.conversions, metrics.search_budget_lost_impression_share FROM campaign WHERE segments.date BETWEEN '2026-11-02' AND '2026-11-02' ORDER BY campaign.id",
      ),
    );
    expect(body).toEqual({
      results: [
        {
          campaign: { id: "5000000001", name: "Search - Cushion covers" },
          segments: { date: "2026-11-02" },
          metrics: {
            costMicros: "1420000000",
            clicks: "160",
            conversions: 2,
            searchBudgetLostImpressionShare: 0.22,
          },
        },
        {
          campaign: { id: "5000000002", name: "PMax - Bed cover sets" },
          segments: { date: "2026-11-02" },
          metrics: { costMicros: "2980000000", clicks: "210", conversions: 1.5 },
        },
      ],
      fieldMask:
        "campaign.id,campaign.name,segments.date,metrics.costMicros,metrics.clicks,metrics.conversions,metrics.searchBudgetLostImpressionShare",
      requestId: "mock-request",
    });
  });

  it("aggregates over the window when segments.date is not selected", async () => {
    const { send } = mockApp();
    const { body } = await send(
      search,
      query("SELECT campaign.id, metrics.impressions FROM campaign WHERE campaign.id = 5000000001"),
    );
    expect(body).toMatchObject({ results: [{ campaign: { id: "5000000001" }, metrics: { impressions: "10600" } }] });
  });

  it("serves ad metrics and search terms", async () => {
    const { send } = mockApp();
    const ads = await send(
      search,
      query(
        "SELECT ad_group_ad.ad.id, metrics.cost_micros FROM ad_group_ad WHERE segments.date = '2026-11-03' LIMIT 1",
      ),
    );
    const terms = await send(
      search,
      query("SELECT search_term_view.search_term, search_term_view.status, metrics.clicks FROM search_term_view"),
    );
    expect(ads.body).toMatchObject({
      results: [{ adGroupAd: { ad: { id: "5100000001" } }, metrics: { costMicros: "1500000000" } }],
    });
    expect(terms.body).toMatchObject({
      results: [
        { searchTermView: { searchTerm: "cotton cushion covers set of 5", status: "NONE" }, metrics: { clicks: "41" } },
        { searchTermView: { searchTerm: "cushion covers 16x16", status: "ADDED" }, metrics: { clicks: "52" } },
      ],
    });
  });

  it("streams results as an array of batches and omits results when nothing matches", async () => {
    const { send } = mockApp();
    const { body } = await send(
      "/google-ads/v26/customers/1234567890/googleAds:searchStream",
      query("SELECT campaign.id FROM campaign WHERE segments.date >= '2027-01-01'"),
    );
    expect(body).toEqual([{ fieldMask: "campaign.id", requestId: "mock-request" }]);
  });

  it("rejects unknown fields, bad queries and other customers with GoogleAdsFailure errors", async () => {
    const { send } = mockApp();
    const unknown = await send(search, query("SELECT campaign.colour FROM campaign"));
    const bad = await send(search, query("DELETE everything"));
    const other = await send(
      "/google-ads/v26/customers/999/googleAds:search",
      query("SELECT campaign.id FROM campaign"),
    );
    expect(unknown.status).toBe(400);
    expect(unknown.body).toMatchObject({
      error: {
        status: "INVALID_ARGUMENT",
        details: [{ errors: [{ errorCode: { queryError: "UNRECOGNIZED_FIELD" } }] }],
      },
    });
    expect(bad.status).toBe(400);
    expect(other.status).toBe(403);
    expect(other.body).toMatchObject({
      error: { details: [{ errors: [{ errorCode: { authorizationError: "USER_PERMISSION_DENIED" } }] }] },
    });
  });

  it("filters metrics on window totals and keeps quoted keywords inside literals", async () => {
    const { send } = mockApp();
    const totals = await send(
      search,
      query("SELECT campaign.id, metrics.impressions FROM campaign WHERE metrics.impressions > 20000"),
    );
    const quoted = await send(
      search,
      query(
        "SELECT search_term_view.search_term FROM search_term_view WHERE search_term_view.search_term IN ('bed and bath, from jaipur', 'cushion covers 16x16')",
      ),
    );
    expect(totals.body).toMatchObject({
      results: [{ campaign: { id: "5000000002" }, metrics: { impressions: "23800" } }],
    });
    expect(quoted.body).toMatchObject({ results: [{ searchTermView: { searchTerm: "cushion covers 16x16" } }] });
  });

  it("averages the budget-lost share only over days that report it", async () => {
    const { send } = mockApp();
    const { body } = await send(
      search,
      query(
        "SELECT campaign.id, metrics.search_budget_lost_impression_share FROM campaign WHERE campaign.id = 5000000001",
      ),
    );
    const share = (body as { results: { metrics: { searchBudgetLostImpressionShare: number } }[] }).results[0]?.metrics
      .searchBudgetLostImpressionShare;
    expect(share).toBeGreaterThan(0.2);
  });

  it("rejects an invalid LIMIT and unknown ORDER BY fields", async () => {
    const { send } = mockApp();
    const limit = await send(search, query("SELECT campaign.id FROM campaign LIMIT abc"));
    const order = await send(search, query("SELECT campaign.id FROM campaign ORDER BY metrics.cost DESC"));
    expect([limit.status, order.status]).toEqual([400, 400]);
    expect(order.body).toMatchObject({
      error: { details: [{ errors: [{ errorCode: { queryError: "UNRECOGNIZED_FIELD" } }] }] },
    });
  });

  it("needs a signed-in caller but no developer token", async () => {
    const { send } = mockApp();
    const json = { query: "SELECT campaign.id FROM campaign" };
    expect((await send(search, { headers: AUTH.bearer, json })).status).toBe(200);
    expect((await send(search, { headers: {}, json })).status).toBe(401);
  });
});

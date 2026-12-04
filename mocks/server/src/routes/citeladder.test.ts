import { describe, expect, it } from "vitest";
import { AUTH, mockApp } from "../testing.ts";

const project = "/citeladder/v1/projects/demo_home_textiles";
const headers = AUTH.bearer;

describe("citeladder mock", () => {
  it("returns the latest run's topic visibility", async () => {
    const { call } = mockApp();
    const { body } = await call(`${project}/visibility`, { headers });
    expect(body).toMatchObject({
      project_id: "demo_home_textiles",
      run_id: "run_2026_11_30",
      week: "2026-11-30",
      topics: [
        {
          topic: "bed cover sets",
          mention_rate: 0.5,
          owned_citation_rate: 0.3,
          top_competitor: "Rival Linen Co",
          competitor_rate: 0.6,
        },
        { topic: "cushion covers", mention_rate: 0.25 },
        { topic: "baby gift sets", mention_rate: 0.25 },
        { topic: "ac blankets", mention_rate: 0.1 },
      ],
    });
  });

  it("selects an earlier week and filters sources by topic", async () => {
    const { call } = mockApp();
    const earlier = await call(`${project}/visibility?week=2026-11-23`, { headers });
    const sources = await call(`${project}/sources?topic=cushion%20covers`, { headers });
    expect(earlier.body).toMatchObject({
      run_id: "run_2026_11_23",
      topics: expect.arrayContaining([expect.objectContaining({ topic: "bed cover sets", mention_rate: 0.4 })]),
    });
    expect(sources.body).toMatchObject({
      sources: [{ topic: "cushion covers", domain: "reviews.example.invalid", owned: false, citations: 7 }],
    });
  });

  it("lists objections with the pages that raise them", async () => {
    const { call } = mockApp();
    const { body } = await call(`${project}/objections`, { headers });
    expect(body).toMatchObject({
      objections: [
        { objection: "Does the colour fade after washing?", pages: 6, example_urls: expect.any(Array) },
        { objection: "Is the fabric too warm for summer?", pages: 3 },
      ],
    });
  });

  it("answers 404 for another project or a week without a run", async () => {
    const { call } = mockApp();
    expect((await call("/citeladder/v1/projects/other/visibility", { headers })).status).toBe(404);
    expect((await call(`${project}/visibility?week=2026-01-05`, { headers })).status).toBe(404);
  });
});

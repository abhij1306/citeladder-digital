import { describe, expect, it } from "vitest";
import { loadScenarios, replayHttp } from "../kit/testing.ts";
import { pullLeads } from "./leads.ts";

const scenario = loadScenarios(new URL("./fixtures/exchanges.json", import.meta.url));

describe("Twenty opportunities as leads", () => {
  it("adds the missing source fields, reads the pipeline in order and leaves out Twenty's sample deals", async () => {
    const { http, replay } = replayHttp(
      { engine: "twenty", baseUrl: "http://twenty.test", headers: { authorization: "Bearer twenty-key" } },
      scenario("pull_leads"),
    );
    const { pipeline, leads } = await pullLeads({ http, contactKey: (value) => `hash of ${value.length}` });
    expect(pipeline.map((step) => step.value)).toEqual(["NEW", "SCREENING", "MEETING", "PROPOSAL", "CUSTOMER"]);
    expect(leads).toMatchObject([
      {
        stage: "CUSTOMER",
        amount: { paise: 45_000_000, currency: "INR" },
        contactKey: "hash of 17",
        sourceLabel: "Facebook Ads",
        utmCampaign: "wardrobe-visit",
        campaignId: "120000001002",
      },
      { stage: "NEW", amount: null, contactKey: null, sourceLabel: null, utmCampaign: null, campaignId: null },
    ]);
    const added = replay.calls.filter((call) => call.method === "POST").map((call) => call.body);
    expect(added).toMatchObject([
      { name: "utmSource" },
      { name: "utmMedium" },
      { name: "utmCampaign" },
      { name: "adCampaignId" },
    ]);
    expect(replay.unused()).toEqual([]);
    expect(JSON.stringify(leads)).not.toMatch(/asha|9810000|Kitchen for/i);
  });
});

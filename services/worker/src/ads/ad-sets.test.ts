import { engineHttp, memoryLedger } from "@citeladder/adapters/kit";
import type { MetaAdsConfig } from "@citeladder/adapters/meta-ads";
import { createLogger } from "@citeladder/core";
import { describe, expect, it } from "vitest";
import { runAdSetsCheck } from "./ad-sets.ts";

const logger = createLogger("ad-sets-test", () => undefined);

function metaAnswering(answers: Readonly<Record<string, unknown>>): MetaAdsConfig {
  const answerFor = (url: string) => Object.entries(answers).find(([path]) => url.includes(path))?.[1];
  const http = engineHttp(
    { engine: "meta_ads", baseUrl: "http://meta.test", headers: {} },
    {
      fetch: (url) => {
        const answer = answerFor(url);
        const denied = { error: { message: "User request limit reached", type: "OAuthException", code: 17 } };
        return Promise.resolve(
          answer === undefined ? Response.json(denied, { status: 400 }) : Response.json(answer, { status: 200 }),
        );
      },
      logger,
      retry: { attempts: 1, baseDelayMs: 0, sleep: () => Promise.resolve() },
    },
  );
  return { http, adAccountId: "1", pageId: "2", ledger: memoryLedger() };
}

const check = (answers: Readonly<Record<string, unknown>>) =>
  runAdSetsCheck(
    { meta: () => ({ kind: "ok", value: metaAnswering(answers) }), logger },
    { clientId: "demo", ad_sets: ["meta:11", "meta:22"].map((ad_set) => ({ campaign: "meta:1", ad_set, ads: 1 })) },
  );

const adSet = (id: string, campaign_id: string) => ({ id, name: `Set ${id}`, campaign_id, status: "ACTIVE" });

describe("runAdSetsCheck", () => {
  it("keeps a problem it already found when Meta stops answering", async () => {
    const problem = "ad set 11 belongs to campaign 9, expected 1";
    expect(await check({ "/11?": adSet("11", "9") })).toEqual({
      kind: "checked",
      ad_sets: [{ ad_set: "meta:11", name: "Set 11", problem }],
    });
  });

  it("says Meta did not answer when nothing wrong was found before it stopped", async () => {
    expect(await check({ "/11?": adSet("11", "1"), "/11/ads": { data: [] } })).toEqual({
      kind: "unavailable",
      reason: "Meta did not answer",
    });
  });
});

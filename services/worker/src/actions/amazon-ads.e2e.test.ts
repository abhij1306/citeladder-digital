import { amazonAdsFromEnv } from "@citeladder/adapters/amazon-ads";
import { NO_WAIT } from "@citeladder/adapters/kit/testing";
import { loadCheck } from "@citeladder/agents";
import { actionSchema, createLogger } from "@citeladder/core";
import { schema } from "@citeladder/db";
import { testDatabaseUrl } from "@citeladder/db/testing";
import { createApp, createStore } from "@citeladder/mocks-server";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { runJob } from "../jobs.ts";
import { createDemoClient, demoDeps, inlineDeps, type DemoClient } from "../test-support.ts";
import { configured } from "../configured.ts";
import { NO_TARGETS, type ExecutionTargets } from "./targets.ts";

const adminUrl = testDatabaseUrl();
const ORIGIN = "http://mocks.test/amazon-ads";
const KELP = "310000000001";
const PROFILE = "3300000000000001";
const ADS_HEADERS = {
  authorization: "Bearer Atza|test",
  "amazon-advertising-api-clientid": "test",
  "amazon-advertising-api-scope": PROFILE,
  "content-type": "application/json",
};

const negativesSchema = z.object({
  campaignNegativeKeywords: z.array(z.object({ keywordText: z.string(), matchType: z.string() })),
});
const writeLogSchema = z.object({ writes: z.array(z.object({ method: z.string(), path: z.string() })) });

describe.skipIf(adminUrl === undefined)("Amazon Ads Actions on the demo client", () => {
  let demo: DemoClient;
  const clock = new Date("2026-12-01T06:30:00Z");
  const store = createStore();
  const mocks = createApp(store);
  let lost: { readonly path: string; readonly delivered: boolean } | null = null;
  const settings = {
    fetch: async (url: string, init?: RequestInit) => {
      if (lost === null || init?.method !== "PUT" || !url.endsWith(lost.path)) return mocks.request(url, init);
      if (lost.delivered) await mocks.request(url, init);
      throw new Error("connection lost");
    },
    logger: createLogger("worker-test", () => undefined),
    retry: NO_WAIT,
  };
  const freshTargets = (): ExecutionTargets => ({
    ...NO_TARGETS,
    amazonAds: configured(() =>
      amazonAdsFromEnv(
        {
          AMAZON_ADS_API_BASE: ORIGIN,
          AMAZON_ADS_LWA_URL: `${ORIGIN}/auth/o2/token`,
          AMAZON_ADS_CLIENT_ID: "amzn1.application-oa2-client.ads",
          AMAZON_ADS_CLIENT_SECRET: "test-secret",
          AMAZON_ADS_REFRESH_TOKEN_DEMO: "Atzr|test",
          AMAZON_ADS_PROFILE_ID_DEMO: PROFILE,
        },
        { clientSlug: "demo", settings },
      ),
    ),
  });
  const deps = () => inlineDeps({ ...demoDeps(demo), executionTargets: freshTargets, now: () => clock });
  const sweep = () =>
    runJob(deps(), { name: "actions_sweep", id: "sweep", payload: { clientId: demo.clientId }, retried: false });
  const adsWrites = async () =>
    writeLogSchema.parse(await (await mocks.request("/_admin/log?prefix=/amazon-ads")).json()).writes;

  async function approvedScenarioAction(fingerprint: string, variant = ""): Promise<string> {
    const check = await loadCheck("marketplace_ads");
    const raw = check.scenarios.flatMap((scenario) => scenario.actions).find((a) => a["fingerprint"] === fingerprint);
    const input = actionSchema.parse({ ...raw, client_id: demo.clientId, check: "marketplace_ads" });
    const [row] = await demo.database.db
      .insert(schema.actions)
      .values({
        clientId: demo.clientId,
        checkKey: "marketplace_ads",
        title: input.title,
        priority: input.priority,
        estImpactPaiseMonth: input.est_impact_paise_month,
        impactKind: input.impact_kind,
        confidence: input.confidence,
        finding: input.finding,
        evidence: input.evidence,
        reasoning: input.reasoning,
        proposal: input.proposal,
        measurement: input.measurement,
        fingerprint: `${input.fingerprint}${variant}`,
        status: "approved",
      })
      .returning({ id: schema.actions.id });
    if (row === undefined) throw new Error("no action row");
    await demo.database.db.insert(schema.actionEvents).values({
      clientId: demo.clientId,
      actionId: row.id,
      type: "approved",
      actor: "test-marketer",
      payload: {},
      at: clock,
    });
    return row.id;
  }

  async function state(actionId: string) {
    const [row] = await demo.database.db
      .select({ status: schema.actions.status })
      .from(schema.actions)
      .where(eq(schema.actions.id, actionId));
    const events = await demo.database.db
      .select({ type: schema.actionEvents.type, payload: schema.actionEvents.payload })
      .from(schema.actionEvents)
      .where(eq(schema.actionEvents.actionId, actionId))
      .orderBy(schema.actionEvents.at);
    return { status: row?.status, events };
  }

  beforeAll(async () => {
    demo = await createDemoClient(adminUrl ?? "");
    await mocks.request("/_admin/scenario/demo", { method: "POST" });
  }, 120_000);

  afterAll(async () => {
    await demo.database.close();
  });

  it("approving a negative-keyword Action adds the negatives to the mock Amazon Ads account once", async () => {
    const actionId = await approvedScenarioAction(`marketplace_ads:add_negative:amazon_ads:${KELP}`);
    await sweep();
    const executed = await state(actionId);
    expect(executed.status).toBe("measuring");
    expect(executed.events.at(-1)).toMatchObject({ type: "executed", payload: { plan: "amazon_negatives" } });
    const listed = await mocks.request(`${ORIGIN}/sp/campaignNegativeKeywords/list`, {
      method: "POST",
      headers: ADS_HEADERS,
      body: JSON.stringify({ campaignIdFilter: { include: [KELP] } }),
    });
    expect(negativesSchema.parse(await listed.json()).campaignNegativeKeywords).toEqual([
      { keywordText: "free bed sheet", matchType: "NEGATIVE_EXACT" },
      { keywordText: "cotton bedsheet double cheap", matchType: "NEGATIVE_EXACT" },
    ]);
    const writes = await adsWrites();
    await runJob(deps(), {
      name: "execute_action",
      id: "again",
      payload: { clientId: demo.clientId, actionId },
      retried: true,
    });
    expect(await adsWrites()).toEqual(writes);
  });

  const bids = () => {
    const ads = store.state().data.amazonAds;
    const own = <T extends { readonly campaignId: string; readonly bidPaise: number }>(rows: readonly T[] = []) =>
      rows.filter((row) => row.campaignId === KELP).map((row) => row.bidPaise);
    return { keywords: own(ads?.keywords), targets: own(ads?.targets) };
  };
  const lowered = (paise: number) => Math.round(paise * 0.71);

  it.each([
    { stage: "after every bid was written", lostOn: { path: "/sp/targets", delivered: true } },
    { stage: "between the keyword and the target bids", lostOn: { path: "/sp/targets", delivered: false } },
    { stage: "after the keyword bids were written", lostOn: { path: "/sp/keywords", delivered: true } },
  ])("changes bids by the approved percentage once when the worker restarts $stage", async ({ stage, lostOn }) => {
    await mocks.request("/_admin/scenario/demo", { method: "POST" });
    store.update((state) => {
      const ads = state.data.amazonAds;
      return ads === undefined
        ? state
        : {
            ...state,
            data: {
              ...state.data,
              amazonAds: { ...ads, targets: ads.targets.map((row) => ({ ...row, campaignId: KELP })) },
            },
          };
    });
    const before = bids();
    expect([before.keywords.length > 0, before.targets.length]).toEqual([true, 1]);
    const actionId = await approvedScenarioAction(`marketplace_ads:bid_change:amazon_ads:${KELP}`, `:${stage}`);
    const execute = () =>
      runJob(deps(), {
        name: "execute_action",
        id: "bids",
        payload: { clientId: demo.clientId, actionId },
        retried: true,
      });
    lost = lostOn;
    try {
      await expect(execute()).rejects.toThrow("connection lost");
    } finally {
      lost = null;
    }
    expect((await state(actionId)).status).toBe("executing");
    await execute();
    expect((await state(actionId)).status).toBe("measuring");
    expect(bids()).toEqual({ keywords: before.keywords.map(lowered), targets: before.targets.map(lowered) });
  });

  it("aborts a bid change with a note when the campaign was paused after approval", async () => {
    const actionId = await approvedScenarioAction(`marketplace_ads:bid_change:amazon_ads:${KELP}`);
    await mocks.request(`${ORIGIN}/sp/campaigns`, {
      method: "PUT",
      headers: ADS_HEADERS,
      body: JSON.stringify({ campaigns: [{ campaignId: KELP, state: "PAUSED" }] }),
    });
    const before = (await adsWrites()).length;
    await sweep();
    const aborted = await state(actionId);
    expect(aborted.status).toBe("failed");
    expect(aborted.events.at(-1)).toMatchObject({
      type: "execution_failed",
      payload: { outcome: "drifted", note: `campaign ${KELP} is PAUSED, expected ENABLED`, plan: "amazon_bids" },
    });
    expect(await adsWrites()).toHaveLength(before);
  });
});

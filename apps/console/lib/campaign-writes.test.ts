import { memoryLedger } from "@citeladder/adapters/kit";
import { loadScenarios, replay } from "@citeladder/adapters/kit/testing";
import { createLogger } from "@citeladder/core";
import { describe, expect, it } from "vitest";
import {
  campaignRefSchema,
  changeSchemas,
  engineLinkBase,
  engineLinks,
  localTimeToInstant,
  NOBODY_CONSENTED,
  writeCampaign,
  type WriteRequest,
} from "./campaign-writes";

const BASE = "http://listmonk.test";
const NO_ENV: NodeJS.ProcessEnv = { NODE_ENV: "test" };
const ENV: NodeJS.ProcessEnv = {
  ...NO_ENV,
  LISTMONK_BASE_URL: BASE,
  LISTMONK_API_USER: "citeladder-api",
  LISTMONK_API_TOKEN: "secret",
};
const NOW = new Date("2026-12-04T06:30:00Z");
const KEY = "4f8e2b7a-1c3d-4e5f-8a9b-0c1d2e3f4a5b";
const logger = createLogger("console-test", () => undefined);
const scenario = loadScenarios(new URL("../../../packages/adapters/listmonk/fixtures/exchanges.json", import.meta.url));
const client = { id: "demo", timeZone: "Asia/Kolkata" };
const consented = { withoutEmailConsent: () => Promise.resolve(0) };

function deps(name: string | null, env: NodeJS.ProcessEnv = ENV) {
  const recorded = replay(BASE, name === null ? [] : scenario(name));
  return {
    recorded,
    deps: { env, fetch: recorded.fetch, logger, now: () => NOW, ledger: memoryLedger(), consent: consented },
  };
}

function request(ref: string, change: WriteRequest["change"]): WriteRequest {
  return { client, ref: campaignRefSchema.parse(ref), change };
}

describe("campaign writes from the Console", () => {
  it("pauses a running Listmonk campaign through the adapter", async () => {
    const { deps: ready, recorded } = deps("pause_running");
    const outcome = await writeCampaign(ready, request("email:11", { verb: "pause", key: KEY }));
    expect(outcome).toEqual({ kind: "applied", ref: "11" });
    expect(recorded.unused()).toEqual([]);
  });

  it("reports drift when the campaign is no longer in the state the marketer saw", async () => {
    const { deps: ready } = deps("schedule_running");
    const outcome = await writeCampaign(
      ready,
      request("email:11", { verb: "schedule", at: "2026-12-08T10:00", key: KEY }),
    );
    expect(outcome).toEqual({ kind: "drifted", note: "campaign 11 is running, expected draft" });
  });

  it("reports a failed write when Listmonk rejects the second step", async () => {
    const recorded = replay(BASE, [
      ...scenario("schedule_draft").slice(0, 4),
      { method: "PUT", path: "/api/campaigns/12/status", status: 400, response: { message: "bad state" } },
    ]);
    const ready = {
      env: ENV,
      fetch: recorded.fetch,
      logger,
      now: () => NOW,
      ledger: memoryLedger(),
      consent: consented,
    };
    const outcome = await writeCampaign(
      ready,
      request("email:12", { verb: "schedule", at: "2026-12-08T10:00", key: KEY }),
    );
    expect(outcome).toEqual({ kind: "failed" });
    expect(recorded.calls.map((call) => `${call.method} ${call.path}`)).toContain("PUT /api/campaigns/12");
  });

  it("refuses to schedule when the audience holds subscribers without stored email consent", async () => {
    const { deps: ready, recorded } = deps("schedule_unconsented");
    const outcome = await writeCampaign(
      { ...ready, consent: NOBODY_CONSENTED },
      request("email:12", { verb: "schedule", at: "2026-12-08T10:00", key: KEY }),
    );
    expect(outcome).toEqual({ kind: "refused", note: "2 subscribers of campaign 12 have no stored email consent" });
    expect(recorded.calls.every((call) => call.method === "GET")).toBe(true);
  });

  it("refuses campaigns that belong to another client's lists", async () => {
    const { deps: ready } = deps("other_client");
    const outcome = await writeCampaign(ready, request("email:13", { verb: "pause", key: KEY }));
    expect(outcome.kind).toBe("refused");
  });

  it("sends a test to the given addresses", async () => {
    const { deps: ready, recorded } = deps("send_test");
    const change = changeSchemas.test.parse({ to: ["team@cube27.test"], key: KEY });
    expect(await writeCampaign(ready, request("email:12", change))).toEqual({ kind: "applied", ref: "12" });
    expect(recorded.calls.at(-1)).toMatchObject({ method: "POST", path: "/api/campaigns/12/test" });
  });

  it("answers without calling an engine when it cannot apply the change", async () => {
    const { deps: unconfigured, recorded } = deps(null, NO_ENV);
    const pause = { verb: "pause", key: KEY } as const;
    expect(await writeCampaign(unconfigured, request("email:12", pause))).toEqual({ kind: "not_connected" });
    expect(await writeCampaign(unconfigured, request("whatsapp:wa_winter_throws", pause))).toEqual({
      kind: "unsupported",
    });
    expect(
      await writeCampaign(unconfigured, request("email:12", { verb: "schedule", at: "2026-12-04T11:00", key: KEY })),
    ).toEqual({ kind: "past" });
    const { deps: ready } = deps(null);
    expect(await writeCampaign(ready, request("email:email_weekend_sale", pause))).toMatchObject({ kind: "refused" });
    expect(recorded.calls).toEqual([]);
  });

  it("parses refs, times in the client's zone and request bodies", () => {
    expect(campaignRefSchema.parse("email:12")).toEqual({ platform: "email", campaignId: "12" });
    expect(campaignRefSchema.parse("email%3A12")).toEqual({ platform: "email", campaignId: "12" });
    expect(campaignRefSchema.parse("social:50%")).toEqual({ platform: "social", campaignId: "50%" });
    expect(campaignRefSchema.safeParse("fax:12").success).toBe(false);
    expect(campaignRefSchema.safeParse("email:").success).toBe(false);
    expect(localTimeToInstant("2026-12-08T10:00", "Asia/Kolkata")?.toISOString()).toBe("2026-12-08T04:30:00.000Z");
    expect(localTimeToInstant("2026-02-30T10:00", "Asia/Kolkata")).toBeNull();
    expect(changeSchemas.schedule.safeParse({ at: "2026-12-08 10:00", key: KEY }).success).toBe(false);
    expect(
      changeSchemas.test.safeParse({
        to: ["a@b.test", "c@d.test", "e@f.test", "g@h.test", "i@j.test", "k@l.test"],
        key: KEY,
      }).success,
    ).toBe(false);
    expect(changeSchemas.pause.safeParse({ key: "not-a-uuid" }).success).toBe(false);
  });

  it("exposes engine links only from configured environment values", () => {
    expect(engineLinks(NO_ENV, { fetch, logger })).toEqual({ listmonk: null, listmonkWrites: false, postiz: null });
    expect(engineLinks({ ...ENV, POSTIZ_BASE_URL: "https://social.test" }, { fetch, logger })).toEqual({
      listmonk: BASE,
      listmonkWrites: true,
      postiz: "https://social.test",
    });
  });

  it("links the browser to public engine addresses while writes keep the internal one", () => {
    const env = {
      ...ENV,
      LISTMONK_PUBLIC_URL: "https://mail.example.test",
      POSTIZ_BASE_URL: "http://postiz:5000",
      POSTIZ_PUBLIC_URL: "https://social.example.test",
      N8N_BASE_URL: "http://n8n:5678",
      N8N_PUBLIC_URL: " ",
    };
    expect(engineLinks(env, { fetch, logger })).toEqual({
      listmonk: "https://mail.example.test",
      listmonkWrites: true,
      postiz: "https://social.example.test",
    });
    expect(engineLinkBase(env, "N8N")).toBeNull();
    expect(engineLinkBase({ NODE_ENV: "test", N8N_BASE_URL: "http://127.0.0.1:5678" }, "N8N")).toBe(
      "http://127.0.0.1:5678",
    );
  });
});

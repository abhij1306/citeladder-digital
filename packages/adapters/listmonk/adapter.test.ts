import { zonedMidnight } from "@citeladder/core";
import { describe, expect, it } from "vitest";
import { memoryLedger } from "../kit/index.ts";
import { collect, loadScenarios, replayHttp } from "../kit/testing.ts";
import {
  listmonk,
  listmonkHttpFromEnv,
  pauseCampaign,
  scheduleCampaign,
  sendTest,
  type ListmonkConfig,
} from "./adapter.ts";
import { campaignEditorUrl } from "./links.ts";

const BASE = "http://listmonk.test";
const TZ = "Asia/Kolkata";
const NOW = new Date("2026-12-04T06:30:00Z");
const SINCE = zonedMidnight("2026-11-27", TZ);
const scenario = loadScenarios(new URL("./fixtures/exchanges.json", import.meta.url));
const EMAIL_CAMPAIGN = { kind: "campaign", channel: "email", scheduledAt: null, audience: "demo" } as const;

function consentFor(withoutConsent: ReadonlySet<string>) {
  const asked: string[][] = [];
  return {
    asked,
    check: {
      withoutEmailConsent: (emails: readonly string[]) => {
        asked.push([...emails]);
        return Promise.resolve(emails.filter((email) => withoutConsent.has(email)).length);
      },
    },
  };
}
const ALL_CONSENTED = consentFor(new Set()).check;

function setup(name: string) {
  const { http, replay } = replayHttp(
    { engine: "listmonk", baseUrl: BASE, headers: { authorization: "token citeladder-api:secret" } },
    scenario(name),
  );
  const cfg: ListmonkConfig = { http, clientSlug: "demo", timeZone: TZ, now: () => NOW, ledger: memoryLedger() };
  return { cfg, replay };
}

describe("Listmonk adapter contract", () => {
  it("pulls the client's campaigns, daily stats and segment reach, ignoring other clients' lists", async () => {
    const { cfg, replay } = setup("pull");
    const records = await collect(listmonk.pull(cfg, SINCE));
    expect(records).toEqual([
      { kind: "segment_reach", channel: "email", segmentId: "baby_buyers", reachable: 2_240 },
      { ...EMAIL_CAMPAIGN, campaignId: "10", name: "Diwali follow-up", status: "ended" },
      { ...EMAIL_CAMPAIGN, campaignId: "11", name: "Welcome series November", status: "live" },
      { ...EMAIL_CAMPAIGN, campaignId: "12", name: "Winter sale", status: "draft" },
      {
        kind: "day",
        channel: "email",
        campaignRef: "10",
        date: "2026-11-28",
        sent: 0,
        delivered: 0,
        opened: 20,
        clicked: 0,
      },
      {
        kind: "day",
        channel: "email",
        campaignRef: "11",
        date: "2026-11-28",
        sent: 6_400,
        delivered: 6_270,
        opened: 1_500,
        clicked: 400,
      },
      {
        kind: "day",
        channel: "email",
        campaignRef: "11",
        date: "2026-11-29",
        sent: 0,
        delivered: 0,
        opened: 1_380,
        clicked: 200,
      },
    ]);
    expect(replay.unused()).toEqual([]);
    expect(replay.calls[0]?.headers["authorization"]).toBe("token citeladder-api:secret");
  });

  it("schedules a draft by setting send_at and then the scheduled status, with the idempotency key", async () => {
    const { cfg, replay } = setup("schedule_draft");
    const sendAt = new Date("2026-12-10T04:30:00Z");
    const consent = consentFor(new Set());
    await expect(
      scheduleCampaign(cfg, { campaignId: 12, sendAt, idempotencyKey: "act-1" }, consent.check),
    ).resolves.toEqual({ kind: "applied", ref: "12" });
    expect(consent.asked).toEqual([["asha@example.invalid", "ravi@example.invalid"]]);
    const writes = replay.calls.filter((call) => call.method === "PUT");
    expect(writes.map((call) => call.path)).toEqual(["/api/campaigns/12", "/api/campaigns/12/status"]);
    expect(writes[0]?.body).toMatchObject({ send_at: "2026-12-10T04:30:00.000Z", lists: [4], name: "Winter sale" });
    expect(writes[1]?.body).toEqual({ status: "scheduled" });
    expect(writes.map((call) => call.headers["idempotency-key"])).toEqual(["act-1", "act-1"]);
  });

  it("leaves a campaign already scheduled for the same time unchanged", async () => {
    const { cfg, replay } = setup("schedule_already");
    const sendAt = new Date("2026-12-10T04:30:00Z");
    await expect(
      scheduleCampaign(cfg, { campaignId: 12, sendAt, idempotencyKey: "act-1" }, ALL_CONSENTED),
    ).resolves.toEqual({
      kind: "unchanged",
      ref: "12",
    });
    expect(replay.calls.every((call) => call.method === "GET")).toBe(true);
  });

  it("aborts with a note when the campaign drifted from the approved state", async () => {
    const { cfg } = setup("schedule_running");
    await expect(
      scheduleCampaign(
        cfg,
        { campaignId: 11, sendAt: new Date("2026-12-10T04:30:00Z"), idempotencyKey: "act-2" },
        ALL_CONSENTED,
      ),
    ).resolves.toEqual({ kind: "drifted", note: "campaign 11 is running, expected draft" });
  });

  it("refuses to schedule when a reachable subscriber has no stored email consent, before any write", async () => {
    const { cfg, replay } = setup("schedule_unconsented");
    const consent = consentFor(new Set(["ravi@example.invalid"]));
    await expect(
      scheduleCampaign(
        cfg,
        { campaignId: 12, sendAt: new Date("2026-12-10T04:30:00Z"), idempotencyKey: "act-4" },
        consent.check,
      ),
    ).resolves.toEqual({ kind: "refused", note: "1 subscribers of campaign 12 have no stored email consent" });
    expect(replay.calls.every((call) => call.method === "GET")).toBe(true);
  });

  it("pauses a running campaign and treats an already paused one as done", async () => {
    const running = setup("pause_running");
    await expect(pauseCampaign(running.cfg, { campaignId: 11, idempotencyKey: "act-3" })).resolves.toEqual({
      kind: "applied",
      ref: "11",
    });
    expect(running.replay.calls.at(-1)?.body).toEqual({ status: "paused" });
    const paused = setup("pause_paused");
    await expect(pauseCampaign(paused.cfg, { campaignId: 11, idempotencyKey: "act-3" })).resolves.toEqual({
      kind: "unchanged",
      ref: "11",
    });
  });

  it("refuses to touch another client's campaign and reports a deleted one as drift", async () => {
    const other = setup("other_client");
    await expect(pauseCampaign(other.cfg, { campaignId: 13, idempotencyKey: "act-4" })).resolves.toEqual({
      kind: "refused",
      note: "campaign 13 does not send to demo's lists",
    });
    const missing = setup("missing");
    await expect(pauseCampaign(missing.cfg, { campaignId: 99, idempotencyKey: "act-5" })).resolves.toEqual({
      kind: "drifted",
      note: "campaign 99 no longer exists in Listmonk",
    });
  });

  it("sends a test once per idempotency key", async () => {
    const { cfg, replay } = setup("send_test");
    const input = { campaignId: 12, to: ["team@store.example.invalid"], idempotencyKey: "test-1" };
    await expect(sendTest(cfg, input)).resolves.toEqual({ kind: "applied", ref: "12" });
    await expect(sendTest(cfg, input)).resolves.toEqual({ kind: "unchanged", ref: "12" });
    const posts = replay.calls.filter((call) => call.method === "POST");
    expect(posts).toHaveLength(1);
    expect(posts[0]?.body).toMatchObject({ subscribers: ["team@store.example.invalid"], lists: [4] });
    await expect(sendTest(cfg, { ...input, to: [] })).rejects.toThrow();
  });

  it("retries a throttled health check and reports a down engine without throwing", async () => {
    await expect(listmonk.health(setup("health_throttled").cfg)).resolves.toEqual({
      kind: "ok",
      detail: "listmonk healthy",
    });
    await expect(listmonk.health(setup("health_down").cfg)).resolves.toMatchObject({ kind: "down" });
  });

  it("reads its base URL and API user from the environment and links to the campaign editor", () => {
    const settings = { fetch: () => Promise.reject(new Error("unused")), logger: setup("pull").cfg.http.logger };
    expect(
      listmonkHttpFromEnv({ LISTMONK_BASE_URL: BASE, LISTMONK_API_USER: "u", LISTMONK_API_TOKEN: " " }, settings),
    ).toBeNull();
    const http = listmonkHttpFromEnv(
      { LISTMONK_BASE_URL: `${BASE}/`, LISTMONK_API_USER: "u", LISTMONK_API_TOKEN: "t" },
      settings,
    );
    expect(http).toMatchObject({ baseUrl: BASE, headers: { authorization: "token u:t" } });
    expect(campaignEditorUrl("https://mail.agency.example", "11")).toBe(
      "https://mail.agency.example/admin/campaigns/11",
    );
  });
});

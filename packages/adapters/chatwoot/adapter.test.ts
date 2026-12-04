import { zonedMidnight } from "@citeladder/core";
import { describe, expect, it } from "vitest";
import { collect, loadScenarios, replayHttp } from "../kit/testing.ts";
import {
  chatwoot,
  chatwootAccount,
  chatwootHttpFromEnv,
  scheduleWhatsappCampaign,
  type ChatwootConfig,
  type ConsentCheck,
  type ScheduleWhatsappCampaign,
} from "./adapter.ts";
import { chatwootUrl } from "./links.ts";

const BASE = "http://chatwoot.test";
const TZ = "Asia/Kolkata";
const NOW = new Date("2026-12-04T06:30:00Z");
const SINCE = zonedMidnight("2026-11-27", TZ);
const scenario = loadScenarios(new URL("./fixtures/exchanges.json", import.meta.url));
const WA_CAMPAIGN = { kind: "campaign", channel: "whatsapp", audience: null } as const;

function setup(name: string) {
  const { http, replay } = replayHttp(
    { engine: "chatwoot", baseUrl: BASE, headers: { api_access_token: "secret" } },
    scenario(name),
  );
  const cfg: ChatwootConfig = { http, accountId: 7, timeZone: TZ, now: () => NOW };
  return { cfg, replay };
}

function consentMissing(count: number): ConsentCheck & { readonly asked: string[][] } {
  const asked: string[][] = [];
  return {
    asked,
    withoutWhatsappConsent: (phones) => {
      asked.push([...phones]);
      return Promise.resolve(count);
    },
  };
}

const WINTER: ScheduleWhatsappCampaign = {
  inboxId: 2,
  labelId: 5,
  title: "Winter throws, repeat buyers",
  template: { name: "winter_throws_repeat_buyers", language: "en" },
  bodyParams: { "1": "{{ contact.name }}", "2": "https://store.example.invalid/winter" },
  scheduledAt: new Date("2026-12-10T04:30:00Z"),
  idempotencyKey: "act-9",
};

describe("Chatwoot adapter contract", () => {
  it("pulls WhatsApp campaigns with template status and daily delivery from campaign conversations", async () => {
    const { cfg, replay } = setup("pull");
    const records = await collect(chatwoot.pull(cfg, SINCE));
    expect(records).toEqual([
      {
        ...WA_CAMPAIGN,
        campaignId: "31",
        name: "Abandoned checkout nudge",
        status: "ended",
        scheduledAt: "2026-11-28T04:30:00.000Z",
      },
      {
        ...WA_CAMPAIGN,
        campaignId: "32",
        name: "Winter throws, repeat buyers",
        status: "scheduled",
        scheduledAt: "2026-12-10T04:30:00.000Z",
      },
      {
        ...WA_CAMPAIGN,
        campaignId: "33",
        name: "Baby gift sets launch",
        status: "template_pending",
        scheduledAt: "2026-12-01T04:30:00.000Z",
      },
      {
        kind: "day",
        channel: "whatsapp",
        campaignRef: "31",
        date: "2026-11-28",
        sent: 2,
        delivered: 2,
        opened: 1,
        clicked: 1,
      },
      {
        kind: "day",
        channel: "whatsapp",
        campaignRef: "31",
        date: "2026-11-29",
        sent: 1,
        delivered: 0,
        opened: 0,
        clicked: 0,
      },
    ]);
    expect(replay.unused()).toEqual([]);
    const filters = replay.calls.filter((call) => call.path.includes("/conversations/filter"));
    expect(filters.map((call) => call.body)).toEqual(
      ["31", "33"].map((id) => ({
        payload: [{ attribute_key: "campaign_id", filter_operator: "equal_to", values: [id], query_operator: null }],
      })),
    );
    expect(replay.calls.some((call) => call.path.endsWith("/conversations/500/messages"))).toBe(false);
    expect(replay.calls[0]?.headers["api_access_token"]).toBe("secret");
  });

  it("creates a WhatsApp campaign on an approved template once every labelled contact has consent", async () => {
    const { cfg, replay } = setup("schedule_ok");
    const consent = consentMissing(0);
    await expect(scheduleWhatsappCampaign(cfg, WINTER, consent)).resolves.toEqual({ kind: "applied", ref: "35" });
    expect(consent.asked).toEqual([["+919800000001", "+919800000002"]]);
    const created = replay.calls.find((call) => call.method === "POST" && call.path.endsWith("/campaigns"));
    expect(created?.headers["idempotency-key"]).toBe("act-9");
    expect(created?.body).toEqual({
      campaign: {
        title: "Winter throws, repeat buyers",
        description: "citeladder:act-9",
        inbox_id: 2,
        message: "Hi {{1}}, winter throws are back in stock: {{2}}",
        scheduled_at: "2026-12-10T04:30:00.000Z",
        audience: [{ type: "Label", id: 5 }],
        template_params: {
          name: "winter_throws_repeat_buyers",
          language: "en",
          processed_params: { body: WINTER.bodyParams },
        },
      },
    });
    expect(replay.unused()).toEqual([]);
  });

  it("never retries the create call, so a lost response cannot schedule the campaign twice", async () => {
    const { cfg, replay } = setup("schedule_create_fails");
    await expect(scheduleWhatsappCampaign(cfg, WINTER, consentMissing(0))).rejects.toThrow("HTTP 502");
    expect(replay.calls.filter((call) => call.method === "POST" && call.path.endsWith("/campaigns"))).toHaveLength(1);
  });

  it("returns the campaign an earlier attempt created for the same idempotency key", async () => {
    const { cfg, replay } = setup("schedule_repeat");
    await expect(scheduleWhatsappCampaign(cfg, WINTER, consentMissing(0))).resolves.toEqual({
      kind: "unchanged",
      ref: "35",
    });
    expect(replay.calls.map((call) => call.method)).toEqual(["GET"]);
  });

  it("never sends when a labelled contact has no stored WhatsApp consent", async () => {
    const { cfg, replay } = setup("schedule_no_consent");
    await expect(scheduleWhatsappCampaign(cfg, WINTER, consentMissing(1))).resolves.toEqual({
      kind: "refused",
      note: "1 contacts in winter-repeat have no stored WhatsApp consent",
    });
    expect(replay.calls.some((call) => call.method === "POST" && call.path.endsWith("/campaigns"))).toBe(false);
  });

  it("aborts with a note when the approved template is no longer approved", async () => {
    const { cfg } = setup("schedule_pending_template");
    const input = { ...WINTER, template: { name: "baby_gift_sets_launch", language: "en" } };
    await expect(scheduleWhatsappCampaign(cfg, input, consentMissing(0))).resolves.toEqual({
      kind: "drifted",
      note: "template baby_gift_sets_launch is PENDING, expected APPROVED",
    });
    const other = setup("schedule_pending_template");
    await expect(scheduleWhatsappCampaign(other.cfg, { ...WINTER, inboxId: 1 }, consentMissing(0))).resolves.toEqual({
      kind: "drifted",
      note: "inbox 1 is not a WhatsApp inbox in this account",
    });
  });

  it("reports health from the account's inboxes", async () => {
    await expect(chatwoot.health(setup("health").cfg)).resolves.toEqual({
      kind: "ok",
      detail: "chatwoot account 7: 1 WhatsApp inboxes",
    });
    await expect(chatwoot.health(setup("health_unauthorized").cfg)).resolves.toMatchObject({ kind: "down" });
  });

  it("reads its settings from the environment and links to conversations and inboxes", () => {
    const env = { CHATWOOT_BASE_URL: BASE, CHATWOOT_API_TOKEN: "t", CHATWOOT_ACCOUNT_ID_DEMO_HOME: "7" };
    const settings = { fetch: () => Promise.reject(new Error("unused")), logger: setup("health").cfg.http.logger };
    expect(chatwootHttpFromEnv(env, settings)).toMatchObject({ baseUrl: BASE, headers: { api_access_token: "t" } });
    expect(chatwootHttpFromEnv({ CHATWOOT_BASE_URL: BASE }, settings)).toBeNull();
    expect(chatwootAccount(env, "demo-home")).toEqual({ kind: "set", accountId: 7 });
    expect(chatwootAccount(env, "other")).toEqual({ kind: "unset" });
    expect(chatwootAccount({ CHATWOOT_ACCOUNT_ID_ACME: "acme-1" }, "acme")).toEqual({
      kind: "invalid",
      variable: "CHATWOOT_ACCOUNT_ID_ACME",
    });
    expect(() =>
      chatwootHttpFromEnv({ CHATWOOT_BASE_URL: "chatwoot:3000", CHATWOOT_API_TOKEN: "t" }, settings),
    ).toThrow("CHATWOOT_BASE_URL must be an http(s) URL");
    expect(
      chatwootUrl("https://chat.agency.example", { kind: "conversation", accountId: 7, conversationId: 501 }),
    ).toBe("https://chat.agency.example/app/accounts/7/conversations/501");
    expect(chatwootUrl("https://chat.agency.example", { kind: "inbox", accountId: 7, inboxId: 2 })).toBe(
      "https://chat.agency.example/app/accounts/7/inbox/2",
    );
  });
});

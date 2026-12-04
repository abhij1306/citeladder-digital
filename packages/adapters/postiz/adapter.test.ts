import { createLogger, zonedMidnight } from "@citeladder/core";
import { describe, expect, it } from "vitest";
import { collect, loadScenarios, replayHttp } from "../kit/testing.ts";
import { pausePost, postiz, postizHttpFromEnv, schedulePost, socialStats, type PostizConfig } from "./adapter.ts";
import { postEditorUrl } from "./links.ts";

const BASE = "http://postiz.test/api/public/v1";
const NOW = new Date("2026-12-04T06:30:00Z");
const SINCE = zonedMidnight("2026-11-27", "Asia/Kolkata");
const scenario = loadScenarios(new URL("./fixtures/exchanges.json", import.meta.url));

function setup(name: string) {
  const { http, replay } = replayHttp(
    { engine: "postiz", baseUrl: BASE, headers: { authorization: "postiz-key" } },
    scenario(name),
  );
  const cfg: PostizConfig = { http, now: () => NOW };
  return { cfg, replay };
}

const DRAFT = { postId: "cm-p4", publishDate: new Date("2026-12-10T04:30:00.000Z"), idempotencyKey: "act-7" };
const QUEUED = { postId: "cm-p3", publishDate: new Date("2026-12-08T04:30:00.000Z"), idempotencyKey: "act-8" };

describe("Postiz adapter contract", () => {
  it("pulls the lookback's posts and upcoming ones, with stats for published posts only", async () => {
    const { cfg, replay } = setup("pull");
    const records = await collect(postiz.pull(cfg, SINCE));
    expect(records).toEqual([
      {
        kind: "post",
        postId: "cm-p1",
        channel: "instagram",
        state: "PUBLISHED",
        scheduledAt: "2026-11-28T05:30:00.000Z",
        publishedAt: "2026-11-28T05:30:00.000Z",
        stats: { kind: "measured", reach: 1_840, clicks: 75 },
      },
      {
        kind: "post",
        postId: "cm-p2",
        channel: "linkedin-page",
        state: "PUBLISHED",
        scheduledAt: "2026-11-30T12:00:00.000Z",
        publishedAt: "2026-11-30T12:00:00.000Z",
        stats: { kind: "not_fetched" },
      },
      {
        kind: "post",
        postId: "cm-p5",
        channel: "facebook",
        state: "ERROR",
        scheduledAt: "2026-12-01T06:00:00.000Z",
        publishedAt: null,
        stats: { kind: "not_fetched" },
      },
      {
        kind: "post",
        postId: "cm-p3",
        channel: "x",
        state: "QUEUE",
        scheduledAt: "2026-12-08T04:30:00.000Z",
        publishedAt: null,
        stats: { kind: "not_fetched" },
      },
      {
        kind: "post",
        postId: "cm-p4",
        channel: "instagram",
        state: "DRAFT",
        scheduledAt: "2026-12-10T04:30:00.000Z",
        publishedAt: null,
        stats: { kind: "not_fetched" },
      },
    ]);
    expect(replay.unused()).toEqual([]);
    expect(replay.calls[0]?.headers["authorization"]).toBe("postiz-key");
  });

  it("schedules a draft through the status endpoint with the idempotency key", async () => {
    const { cfg, replay } = setup("schedule_draft");
    await expect(schedulePost(cfg, DRAFT)).resolves.toEqual({ kind: "applied", ref: "cm-p4" });
    const put = replay.calls.find((call) => call.method === "PUT");
    expect(put?.body).toEqual({ status: "schedule" });
    expect(put?.headers["idempotency-key"]).toBe("act-7");
  });

  it("leaves a queued post alone when asked to schedule it again", async () => {
    const { cfg, replay } = setup("queued");
    await expect(schedulePost(cfg, QUEUED)).resolves.toEqual({ kind: "unchanged", ref: "cm-p3" });
    expect(replay.calls.map((call) => call.method)).toEqual(["GET"]);
  });

  it("pauses a queued post by moving it back to draft", async () => {
    const { cfg, replay } = setup("pause_queued");
    await expect(pausePost(cfg, QUEUED)).resolves.toEqual({ kind: "applied", ref: "cm-p3" });
    expect(replay.calls.find((call) => call.method === "PUT")?.body).toEqual({ status: "draft" });
  });

  it("aborts with a note when the post drifted since approval", async () => {
    await expect(
      pausePost(setup("published").cfg, {
        postId: "cm-p1",
        publishDate: new Date("2026-11-28T05:30:00.000Z"),
        idempotencyKey: "a",
      }),
    ).resolves.toEqual({ kind: "drifted", note: "post cm-p1 is PUBLISHED, expected QUEUE" });
    await expect(
      pausePost(setup("queued").cfg, { ...QUEUED, publishDate: new Date("2026-12-08T09:00:00.000Z") }),
    ).resolves.toEqual({ kind: "drifted", note: "post cm-p3 moved to 2026-12-08T04:30:00.000Z" });
    await expect(schedulePost(setup("gone").cfg, DRAFT)).resolves.toEqual({
      kind: "drifted",
      note: "post cm-p4 is no longer in Postiz at that date",
    });
    const late = setup("schedule_draft");
    const lateCfg = { ...late.cfg, now: () => new Date("2026-12-11T00:00:00Z") };
    await expect(schedulePost(lateCfg, DRAFT)).resolves.toMatchObject({ kind: "drifted" });
    expect(late.replay.calls.some((call) => call.method === "PUT")).toBe(false);
  });

  it("stops fetching stats once analytics is rate limited and keeps the pull going", async () => {
    const { cfg, replay } = setup("pull_rate_limited");
    const records = await collect(postiz.pull(cfg, SINCE));
    expect(records).toHaveLength(5);
    expect(records.every((record) => record.stats.kind === "not_fetched")).toBe(true);
    expect(replay.unused()).toEqual([]);
  });

  it("retries a rate-limited health check and reports healthy", async () => {
    const { cfg, replay } = setup("rate_limited");
    await expect(postiz.health(cfg)).resolves.toEqual({ kind: "ok", detail: "postiz healthy" });
    expect(replay.calls).toHaveLength(2);
  });
});

describe("Postiz stats, configuration and links", () => {
  it("prefers reach over impressions and leaves missing metrics unknown", () => {
    expect(
      socialStats([
        { label: "Impressions", total: 900, data: [] },
        { label: "Reach", data: [{ total: 300, date: "2026-12-01" }] },
      ]),
    ).toEqual({ kind: "measured", reach: 300, clicks: null });
    expect(socialStats([{ label: "Likes", total: Number.NaN, data: [] }])).toEqual({
      kind: "measured",
      reach: null,
      clicks: null,
    });
  });

  it("builds the public API target from env per client", () => {
    const settings = { fetch, logger: createLogger("test", () => undefined) };
    const env = { POSTIZ_BASE_URL: "http://postiz.local:4007/", POSTIZ_API_KEY_DEMO: "pk" };
    expect(postizHttpFromEnv(env, { clientSlug: "demo", settings })).toMatchObject({
      baseUrl: "http://postiz.local:4007/api/public/v1",
      headers: { authorization: "pk" },
    });
    expect(postizHttpFromEnv(env, { clientSlug: "other", settings })).toBeNull();
    const nested = { POSTIZ_BASE_URL: "https://host.test/postiz", POSTIZ_API_KEY_DEMO: "pk" };
    expect(postizHttpFromEnv(nested, { clientSlug: "demo", settings })?.baseUrl).toBe(
      "https://host.test/postiz/api/public/v1",
    );
  });

  it("links to the post on Postiz's own screen", () => {
    expect(postEditorUrl("https://social.example.test", "cm-p1")).toBe(
      "https://social.example.test/p/cm-p1?share=true",
    );
    expect(postEditorUrl("https://host.test/postiz/", "cm-p1")).toBe("https://host.test/postiz/p/cm-p1?share=true");
  });
});

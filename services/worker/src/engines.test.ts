import type { MessagingRecord } from "@citeladder/adapters/messaging";
import { cleanTablesFor } from "@citeladder/db";
import { testDatabaseUrl } from "@citeladder/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pullMessaging, type MessagingSource } from "./engines.ts";
import { engineLookbackStart, runJob } from "./jobs.ts";
import { createDemoClient, demoDeps, TEST_NOW, type DemoClient } from "./test-support.ts";

const adminUrl = testDatabaseUrl();

function source(
  channel: MessagingSource["channel"],
  records: readonly MessagingRecord[],
  seen: Date[],
): MessagingSource {
  return {
    channel,
    pull: async function* (since) {
      seen.push(since);
      yield* records;
    },
  };
}

const EMAIL_CAMPAIGN = { kind: "campaign", channel: "email", scheduledAt: null, audience: "Baby buyers" } as const;
const EMAIL: readonly MessagingRecord[] = [
  { kind: "segment_reach", channel: "email", segmentId: "baby_buyers", reachable: 2_000 },
  { kind: "segment_reach", channel: "email", segmentId: "baby_buyers", reachable: 240 },
  { kind: "segment_reach", channel: "email", segmentId: "unknown_segment", reachable: 10 },
  {
    ...EMAIL_CAMPAIGN,
    campaignId: "11",
    name: "Welcome series",
    status: "scheduled",
    scheduledAt: "2026-11-27T04:30:00.000Z",
  },
  { ...EMAIL_CAMPAIGN, campaignId: "11", name: "Welcome series November", status: "live", audience: "x".repeat(3_000) },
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
];
const WHATSAPP: readonly MessagingRecord[] = [
  {
    ...EMAIL_CAMPAIGN,
    channel: "whatsapp",
    campaignId: "31",
    name: "Abandoned checkout nudge",
    status: "ended",
    scheduledAt: "2026-11-28T04:30:00.000Z",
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
];

describe.skipIf(adminUrl === undefined)("pull_engines from Listmonk and Chatwoot", () => {
  let demo: DemoClient;

  beforeAll(async () => {
    demo = await createDemoClient(adminUrl ?? "");
  });

  afterAll(async () => {
    await demo.database.close();
  });

  it("upserts engine-owned columns only, once per campaign, keeping attributed orders, coupons and other channels' reach", async () => {
    const tables = cleanTablesFor(demo.clientId);
    const { db } = demo.database;
    await db.insert(tables.campaigns).values({
      platform: "whatsapp",
      campaignId: "31",
      name: "Old name",
      status: "live",
      couponCode: "COMEBACK10",
    });
    await db.insert(tables.messagingDaily).values({
      channel: "whatsapp",
      campaignRef: "31",
      date: "2026-11-28",
      sent: 1,
      delivered: 1,
      clicked: 0,
      orders: 3,
      revenuePaise: 900_000,
    });
    await db
      .insert(tables.segments)
      .values({ segmentId: "baby_buyers", name: "Baby product buyers", waReachable: 1_180 });
    const seen: Date[] = [];
    const sources = [source("email", EMAIL, seen), source("whatsapp", WHATSAPP, seen)];
    const since = new Date("2026-11-26T18:30:00Z");

    await expect(pullMessaging(db, tables, { sources, since })).resolves.toEqual({
      kind: "pulled",
      sources: "email,whatsapp",
      campaigns: 2,
      messagingDays: 2,
      segmentsReached: 1,
    });
    await pullMessaging(db, tables, { sources, since });

    expect(seen).toEqual([since, since, since, since]);
    const campaigns = await db.select().from(tables.campaigns);
    expect(
      campaigns.map(({ platform, campaignId, name, status, couponCode, audience, scheduledAt }) => ({
        platform,
        campaignId,
        name,
        status,
        couponCode,
        audience,
        scheduledAt: scheduledAt?.toISOString() ?? null,
      })),
    ).toEqual(
      expect.arrayContaining([
        {
          platform: "whatsapp",
          campaignId: "31",
          name: "Abandoned checkout nudge",
          status: "ended",
          couponCode: "COMEBACK10",
          audience: "Baby buyers",
          scheduledAt: "2026-11-28T04:30:00.000Z",
        },
        {
          platform: "email",
          campaignId: "11",
          name: "Welcome series November",
          status: "live",
          couponCode: null,
          audience: null,
          scheduledAt: null,
        },
      ]),
    );
    const days = await db.select().from(tables.messagingDaily);
    expect(days).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          channel: "whatsapp",
          campaignRef: "31",
          sent: 2,
          delivered: 2,
          opened: 1,
          orders: 3,
          revenuePaise: 900_000,
        }),
        expect.objectContaining({ channel: "email", campaignRef: "11", sent: 6_400, opened: 1_500, orders: 0 }),
      ]),
    );
    expect(days).toHaveLength(2);
    const [segment] = await db.select().from(tables.segments);
    expect(segment).toMatchObject({ emailReachable: 2_240, waReachable: 1_180 });
  });

  it("skips when no engine is configured and pulls the client's lookback window in its time zone", async () => {
    const tables = cleanTablesFor(demo.clientId);
    await expect(pullMessaging(demo.database.db, tables, { sources: [], since: TEST_NOW })).resolves.toEqual({
      kind: "skipped",
      reason: "no messaging engine is configured for this client",
    });
    const seen: Date[] = [];
    const deps = {
      ...demoDeps(demo),
      engineFixtures: () => null,
      messagingSources: () => [source("whatsapp", WHATSAPP, seen)],
      enqueue: () => Promise.resolve(),
      followUp: () => Promise.resolve(),
    };
    await expect(
      runJob(deps, { name: "pull_engines", id: "pull-1", payload: { clientId: demo.clientId }, retried: false }),
    ).resolves.toMatchObject({ result: "pulled", sources: "whatsapp", campaigns: 1 });
    expect(seen).toEqual([engineLookbackStart(TEST_NOW, "Asia/Kolkata")]);
    expect(engineLookbackStart(TEST_NOW, "Asia/Kolkata").toISOString()).toBe("2026-11-26T18:30:00.000Z");
  });
});

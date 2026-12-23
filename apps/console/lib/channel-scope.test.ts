import { DEFAULT_TIMEZONE, periodRange } from "@citeladder/core";
import { cleanTablesFor, createClient } from "@citeladder/db";
import { createTestDatabase, testDatabaseUrl, type TestDatabase } from "@citeladder/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { channelScope } from "./channel-scope";

const adminUrl = testDatabaseUrl();

describe.skipIf(adminUrl === undefined)("channel menu and figures of a page", () => {
  let database: TestDatabase;
  let clientId: string;

  const scopeOf = (channel: "shopify" | "amazon" | "zepto") =>
    channelScope(database.db, {
      clientId,
      timeZone: DEFAULT_TIMEZONE,
      period: periodRange({ kind: "month", month: "2026-11" }, DEFAULT_TIMEZONE),
      channel,
    });

  beforeAll(async () => {
    database = await createTestDatabase(adminUrl ?? "");
    clientId = `${database.prefix}_scope`;
    await createClient(database.db, { client: { slug: clientId, name: "Scope" }, actor: "test" });
    const paid = { createdAt: new Date("2026-11-10T06:00:00Z"), financialStatus: "paid" };
    await database.db.insert(cleanTablesFor(clientId).orders).values([
      { ...paid, orderId: "a1", totalPaise: 5_000, channel: "amazon" },
      { ...paid, orderId: "s1", totalPaise: 10_000, channel: "shopify" },
    ]);
  });

  afterAll(() => database.close());

  it("lists the channels without their figures on Shopify", async () => {
    expect(await scopeOf("shopify")).toEqual({ channels: ["shopify", "amazon"], row: undefined });
  });

  it("adds the figures of the chosen marketplace, or none when it sold nothing", async () => {
    const amazon = await scopeOf("amazon");
    expect(amazon.channels).toEqual(["shopify", "amazon"]);
    expect(amazon.row).toMatchObject({ channel: "amazon", orders: 1, revenuePaise: 5_000 });
    expect(await scopeOf("zepto")).toEqual({ channels: ["shopify", "amazon"], row: undefined });
  });
});

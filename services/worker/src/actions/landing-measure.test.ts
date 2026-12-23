import { cleanTablesFor, createClient } from "@citeladder/db";
import { createTestDatabase, testDatabaseUrl, type TestDatabase } from "@citeladder/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { measureValue } from "./warehouse.ts";

const adminUrl = testDatabaseUrl();
const window = { from: "2026-11-01", to: "2026-11-15" };

describe.skipIf(adminUrl === undefined)("landing page measurement queries", () => {
  let database: TestDatabase;
  let clientId: string;
  const read = (queryId: string, params: Record<string, string>, span = window) =>
    measureValue(database.db, { clientId, timeZone: "Asia/Kolkata", queryId, window: span, params });

  beforeAll(async () => {
    database = await createTestDatabase(adminUrl ?? "");
    clientId = `${database.prefix}_measure`;
    await createClient(database.db, { client: { slug: clientId, name: clientId }, actor: "test" });
    const row = { landingPage: "/quilt", device: "mobile" as const };
    await database.db.insert(cleanTablesFor(clientId).landingPageEventsDaily).values([
      { ...row, date: "2026-11-01", event: "session", sessions: 900 },
      { ...row, date: "2026-11-14", event: "session", sessions: 100 },
      { ...row, date: "2026-11-15", event: "session", sessions: 5_000 },
      { ...row, date: "2026-11-14", event: "purchase", sessions: 25 },
      { ...row, landingPage: "/other", date: "2026-11-02", event: "session", sessions: 700 },
    ]);
  });

  afterAll(() => database.close());

  it("counts the page's visits and conversions up to the window's end", async () => {
    const params = { page: "/quilt", goal: "purchase" };
    expect(await read("landing_page_visits", params)).toBe(1_000);
    expect(await read("landing_page_conversions", params)).toBe(25);
    expect(await read("landing_page_conversion", params)).toBe(2.5);
  });

  it("reads a real zero as zero and an event GA4 never sent as unknown", async () => {
    expect(await read("landing_page_conversions", { page: "/other", goal: "purchase" })).toBe(0);
    expect(await read("landing_page_conversions", { page: "/other", goal: "generate_lead" })).toBeNull();
    expect(await read("landing_page_visits", { page: "/gone", goal: "purchase" })).toBeNull();
  });
});

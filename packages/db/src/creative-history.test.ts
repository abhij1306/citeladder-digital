import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createClient } from "./clients.ts";
import { creativeHistory } from "./creative-history.ts";
import { createTestDatabase, testDatabaseUrl, type TestDatabase } from "./test-database.ts";

const adminUrl = testDatabaseUrl();

describe.skipIf(adminUrl === undefined)("creativeHistory", () => {
  let database: TestDatabase;
  let clientA: string;
  let clientB: string;

  beforeAll(async () => {
    database = await createTestDatabase(adminUrl ?? "");
    clientA = `${database.prefix}_a`;
    clientB = `${database.prefix}_b`;
    for (const slug of [clientA, clientB]) {
      await createClient(database.db, { client: { slug, name: slug }, actor: "test" });
    }
    const schema = `c_${clientA}`;
    await database.db.$client.unsafe(`
      insert into ${schema}.creatives (platform, creative_id, name, format, channel, title, body)
      values ('meta', 'c1', 'Reel', 'Video', 'meta_ads', 'Diwali gifts', 'Flat 20% off'),
             ('meta', 'c2', 'Dynamic', 'Dynamic', 'meta_ads', null, null),
             ('google', 'c3', 'Search', 'Search', 'google_ads', null, null);
      insert into ${schema}.creative_ads (platform, ad_id, creative_id, changed_on)
      values ('meta', 'a1', 'c1', null), ('meta', 'a2', 'c2', null), ('meta', 'old', 'c1', null),
             ('meta', 'swapped', 'c1', current_date - 3), ('google', 'g1', 'c3', null);
      insert into ${schema}.ad_daily (platform, campaign_id, ad_id, date, spend_paise, impressions, clicks, platform_orders, platform_revenue_paise, platform_leads)
      values ('meta', '1', 'a1', current_date - 3, 10000, 100, 5, 2, 0, 7),
             ('meta', '1', 'a1', current_date - 4, 15000, 100, 5, 1, 0, null),
             ('meta', '1', 'a2', current_date - 3, 5000, 100, 5, 0, 0, null),
             ('meta', '1', 'gone', current_date - 3, 5000, 100, 5, 9, 0, 9),
             ('meta', '1', 'swapped', current_date - 2, 2000, 100, 5, 1, 0, null),
             ('meta', '1', 'swapped', current_date - 3, 90000, 100, 5, 50, 0, null),
             ('meta', '1', 'swapped', current_date - 9, 90000, 100, 5, 50, 0, null),
             ('meta', '1', 'old', current_date - 500, 10000, 100, 5, 4, 0, 4),
             ('google', '2', 'g1', current_date - 3, 10000, 100, 5, 5, 0, null);
    `);
  });

  afterAll(() => database.close());

  const read = (clientId: string, result: "orders" | "leads") =>
    creativeHistory(database.db, { clientId, timeZone: "Asia/Kolkata", at: new Date(), result });

  it("totals a year of each Meta ad's spend and orders, only for days it showed its present creative", async () => {
    expect(await read(clientA, "orders")).toEqual([
      {
        campaign: "1",
        spendPaise: 25_000,
        results: 3,
        traits: { format: "video", angles: ["gifting", "festival"], offer: "percent_off" },
      },
      { campaign: "1", spendPaise: 5_000, results: 0, traits: { format: null, angles: null, offer: null } },
      expect.objectContaining({ spendPaise: 2_000, results: 1 }),
    ]);
  });

  it("leaves out days on which Meta reported no lead count, instead of reading them as zero", async () => {
    expect(await read(clientA, "leads")).toEqual([expect.objectContaining({ spendPaise: 10_000, results: 7 })]);
  });

  it("reads nothing of another client", async () => {
    expect(await read(clientB, "orders")).toEqual([]);
  });
});

import { loadCheck } from "@citeladder/agents";
import { addDays, periodRange } from "@citeladder/core";
import { createClient, leadBoard, leadCampaigns, leadKpis, matchLeads } from "@citeladder/db";
import { createTestDatabase, testDatabaseUrl, type TestDatabase } from "@citeladder/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { seedDemoLeads } from "./leads.ts";

const adminUrl = testDatabaseUrl();
const TZ = "Asia/Kolkata";
const count = z.coerce.number();
const claimSchema = z.object({
  campaign: z.string(),
  name: z.string(),
  spend_paise: count,
  claimed_leads: count,
  leads: count,
  qualified: count,
});
const evidenceSchema = z.object({ evidence: z.array(z.object({ snapshot: z.array(claimSchema).optional() })) });

describe.skipIf(adminUrl === undefined)("the lead generation demo client", () => {
  let database: TestDatabase;
  let clientId: string;

  beforeAll(async () => {
    database = await createTestDatabase(adminUrl ?? "");
    clientId = `${database.prefix}_demo`;
    await createClient(database.db, {
      client: { slug: clientId, name: "Demo", businessModel: "lead_gen" },
      actor: "test",
    });
    await seedDemoLeads(database.db, clientId);
    await matchLeads(database.db, clientId);
  }, 180_000);

  afterAll(() => database.close());

  it("holds exactly the numbers its lead truth Actions quote", async () => {
    const check = await loadCheck("lead_truth");
    const scenario = check.scenarios.find((entry) => entry.kind === "positive");
    const quoted = (scenario?.actions ?? []).flatMap((action) =>
      evidenceSchema.parse(action).evidence.flatMap((item) => item.snapshot ?? []),
    );
    const end = addDays(scenario?.as_of ?? "", -14);
    const rows = await leadCampaigns(database.db, {
      clientId,
      timeZone: TZ,
      period: periodRange({ kind: "days", days: 28, through: addDays(end, -1) }, TZ),
    });
    const held = new Map(
      rows.map((row) => [
        `${row.platform}:${row.campaignId}`,
        {
          campaign: `${row.platform}:${row.campaignId}`,
          name: row.name,
          spend_paise: row.spendPaise,
          claimed_leads: row.claimedLeads,
          leads: row.leads,
          qualified: row.qualified,
        },
      ]),
    );
    expect(quoted).toHaveLength(3);
    for (const row of quoted) expect(held.get(row.campaign)).toEqual(row);
  });

  it("shows every stage, unmatched leads and valued customers, and adds nothing when it runs again", async () => {
    const november = { clientId, timeZone: TZ, period: periodRange({ kind: "month", month: "2026-11" }, TZ) };
    const board = await leadBoard(database.db, november);
    expect(board.stages.every((row) => row.leads > 0)).toBe(true);
    expect(board.channels.some((row) => row.kind === "unmatched")).toBe(true);
    expect(board.kpis.customers).toBeGreaterThan(board.kpis.valuedCustomers);
    expect(board.kpis.valuedCustomers).toBeGreaterThan(0);
    expect(await seedDemoLeads(database.db, clientId)).toEqual({ leads: 0 });
    expect(await leadKpis(database.db, november)).toEqual(board.kpis);
  });
});

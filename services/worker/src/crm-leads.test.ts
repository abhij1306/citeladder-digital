import { createLogger, periodRange } from "@citeladder/core";
import { createClient, leadBoard } from "@citeladder/db";
import { createTestDatabase, testDatabaseUrl, type TestDatabase } from "@citeladder/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pullCrmLeads } from "./crm-leads.ts";
import type { CrmSocialSource } from "./crm-social.ts";

const adminUrl = testDatabaseUrl();
const NOW = new Date("2026-12-12T06:00:00Z");
const TZ = "Asia/Kolkata";
const logger = createLogger("crm-leads-test", () => undefined);
const oneLead: CrmSocialSource["leads"] = () =>
  Promise.resolve({
    pipeline: [{ value: "MEETING", label: "Meeting" }],
    leads: [
      {
        leadRef: "19f1257b-7ba4-4b42-bf68-efa23c2d678d",
        createdAt: new Date("2026-12-10T06:00:00Z"),
        stage: "MEETING",
        closeDate: null,
        amount: null,
        contactKey: null,
        sourceLabel: "Walk-in",
        utmSource: null,
        utmMedium: null,
        utmCampaign: null,
        campaignId: null,
      },
    ],
  });

describe.skipIf(adminUrl === undefined)("CRM leads for a client", () => {
  let database: TestDatabase;
  let leadClient: string;
  let store: string;
  const pull = (clientId: string, source: CrmSocialSource["leads"]) =>
    pullCrmLeads(database.db, { clientId, source, now: NOW, logger });

  beforeAll(async () => {
    database = await createTestDatabase(adminUrl ?? "");
    leadClient = `${database.prefix}_l`;
    store = `${database.prefix}_s`;
    await createClient(database.db, {
      client: { slug: leadClient, name: "Leads", businessModel: "lead_gen" },
      actor: "test",
    });
    await createClient(database.db, { client: { slug: store, name: "Store" }, actor: "test" });
  });

  afterAll(() => database.close());

  it("fills the Leads screen of a lead client and never asks a store's CRM", async () => {
    await expect(pull(store, () => Promise.reject(new Error("asked")))).resolves.toEqual({ kind: "not_a_lead_client" });
    await expect(pull(leadClient, oneLead)).resolves.toMatchObject({ kind: "ran", outcome: { leads: 1, added: 1 } });
    const period = periodRange({ kind: "month", month: "2026-12" }, TZ);
    const board = await leadBoard(database.db, { clientId: leadClient, timeZone: TZ, period });
    expect(board.kpis).toMatchObject({ leads: 1, qualified: 1 });
  });

  it("keeps the leads it has when the CRM is off or fails", async () => {
    await expect(pull(leadClient, null)).resolves.toEqual({ kind: "ran", outcome: "not_configured" });
    await expect(pull(leadClient, () => Promise.reject(new Error("down")))).resolves.toEqual({
      kind: "ran",
      outcome: "failed",
    });
    await expect(pull(leadClient, oneLead)).resolves.toMatchObject({ outcome: { added: 0, changed: 0, removed: 0 } });
  });
});

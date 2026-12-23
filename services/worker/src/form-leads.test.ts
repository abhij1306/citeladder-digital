import { createLogger, directCredentialsSchema, LIMITS, type FormLead } from "@citeladder/core";
import {
  createClient,
  leadFormSetup,
  leadFormSyncOf,
  saveDirectSource,
  secretBox,
  setLeadFormSync,
} from "@citeladder/db";
import { createTestDatabase, testDatabaseUrl, type TestDatabase } from "@citeladder/db/testing";
import { directDepsFromEnv } from "@citeladder/ingest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { CrmSocialSource } from "./crm-social.ts";
import { bringFormLeads } from "./form-leads.ts";

const adminUrl = testDatabaseUrl();
const NOW = new Date("2026-12-21T06:00:00Z");
const box = secretBox("test-only-app-encryption-key-0123456789");
const logger = createLogger("form-leads-test", () => undefined);
const DAY_MS = 86_400_000;

describe.skipIf(adminUrl === undefined)("lead forms of a client", () => {
  let database: TestDatabase;
  let client: string;
  let store: string;
  let refuse: boolean;
  let since: number[];
  let written: FormLead[];
  let searches: string[];
  let duringRead: () => Promise<unknown>;

  const write: CrmSocialSource["formLeads"] = (leads) => {
    written.push(...leads);
    return Promise.resolve({ added: leads.length, known: 0, refused: 0 });
  };
  const google = (url: URL, body: string): Promise<Response> => {
    if (url.hostname === "oauth2.googleapis.com") return Promise.resolve(Response.json({ access_token: "t" }));
    searches.push(body);
    return Promise.resolve(Response.json({ results: [] }));
  };
  const platforms = async (input: string, init?: RequestInit): Promise<Response> => {
    const url = new URL(input);
    if (url.hostname.endsWith("googleapis.com")) return google(url, String(init?.body));
    if (refuse) {
      const error = { message: "(#200) Requires leads_retrieval permission", code: 200 };
      return Promise.resolve(new Response(JSON.stringify({ error }), { status: 403 }));
    }
    if (url.pathname.endsWith("/ads")) {
      return Promise.resolve(
        Response.json({ data: [{ id: "11", campaign: { id: "1", objective: "OUTCOME_LEADS" } }] }),
      );
    }
    await duringRead();
    since.push(JSON.parse(url.searchParams.get("filtering") ?? "[]")[0].value * 1_000);
    const lead = { id: "l1", created_time: "2026-12-20T05:00:00+0000", field_data: [] };
    return Promise.resolve(Response.json({ data: [lead] }));
  };
  const bring = (input: { readonly write: CrmSocialSource["formLeads"]; readonly now?: Date }) => {
    const now = () => input.now ?? NOW;
    const access = directDepsFromEnv({ NODE_ENV: "test" }, { db: database.db, box, fetch: platforms, logger, now });
    const direct = { access, seededOnly: () => false };
    return bringFormLeads({ db: database.db, direct, logger, now }, { clientId: client, write: input.write });
  };
  const turn = (clientId: string, enabled: boolean) =>
    setLeadFormSync(database.db, { clientId, enabled, actor: "admin@example.com", now: NOW });

  beforeAll(async () => {
    database = await createTestDatabase(adminUrl ?? "");
    client = `${database.prefix}_l`;
    store = `${database.prefix}_s`;
    await createClient(database.db, {
      client: { slug: client, name: "Leads", businessModel: "lead_gen" },
      actor: "test",
    });
    await createClient(database.db, { client: { slug: store, name: "Store" }, actor: "test" });
  });
  beforeEach(() => {
    refuse = false;
    since = [];
    written = [];
    searches = [];
    duringRead = () => Promise.resolve();
  });
  afterAll(() => database.close());

  it("reads nothing until an admin turns it on, and only for a lead client", async () => {
    await expect(bring({ write })).resolves.toEqual({});
    await expect(turn(store, true)).resolves.toBe(false);
    await expect(turn(client, true)).resolves.toBe(true);
    await expect(bring({ write })).resolves.toEqual({ formLeads: "failed" });
    expect((await leadFormSyncOf(database.db, client))?.note).toBe("No Meta or Google Ads account is connected");
    expect(written).toEqual([]);
  });

  it("starts a week back, then continues a day before the last full read", async () => {
    const credentials = directCredentialsSchema.parse({
      source: "facebook_marketing",
      auth: "token",
      account: "act_900",
      token: "EAAB-meta-token",
      pageId: "",
    });
    await saveDirectSource(database.db, { box, clientId: client, credentials, actor: "admin@example.com" });
    await expect(bring({ write })).resolves.toMatchObject({ formLeadsAdded: 1 });
    expect(written).toMatchObject([{ platform: "meta", id: "l1", campaignId: "1" }]);
    expect((await leadFormSetup(database.db, client)).sync).toMatchObject({
      readAt: { meta: NOW, google: null },
      note: null,
    });
    await bring({ write });
    expect(since).toEqual([NOW.getTime() - LIMITS.formLeadBackfillDays * DAY_MS, NOW.getTime() - DAY_MS]);
  });

  it("keeps its place and says why when Meta refuses or Twenty is down", async () => {
    refuse = true;
    const later = new Date(NOW.getTime() + DAY_MS);
    await bring({ write, now: later });
    expect(await leadFormSyncOf(database.db, client)).toMatchObject({
      readAt: { meta: NOW, google: null },
      note: expect.stringContaining("leads_retrieval"),
    });
    refuse = false;
    await expect(bring({ write: () => Promise.reject(new Error("down")), now: later })).resolves.toEqual({
      formLeads: "failed",
    });
    expect(await leadFormSyncOf(database.db, client)).toMatchObject({ readAt: { meta: NOW } });
    await bring({ write: null, now: later });
    expect((await leadFormSyncOf(database.db, client))?.note).toContain("Twenty is not set up");
  });

  it("gives each platform its own place, so one connected later still starts a week before the switch", async () => {
    const credentials = directCredentialsSchema.parse({
      source: "google_ads",
      auth: "oauth",
      account: "123-456-7890",
      managerId: "",
      clientId: "client-id",
      clientSecret: "client-secret",
      refreshToken: "refresh-token",
    });
    await saveDirectSource(database.db, { box, clientId: client, credentials, actor: "admin@example.com" });
    refuse = true;
    const later = new Date(NOW.getTime() + 2 * DAY_MS);
    await bring({ write, now: later });
    expect(searches).toEqual([expect.stringContaining("submission_date_time >= '2026-12-14 00:00:00'")]);
    expect((await leadFormSyncOf(database.db, client))?.readAt).toEqual({ meta: NOW, google: later });
  });

  it("adds nothing when it is turned off while Meta is still answering", async () => {
    duringRead = () => turn(client, false);
    await expect(bring({ write })).resolves.toEqual({});
    expect(since).toHaveLength(1);
    expect(written).toEqual([]);
    await turn(client, true);
  });

  it("stops when it is turned off", async () => {
    await turn(client, false);
    await expect(bring({ write })).resolves.toEqual({});
  });
});

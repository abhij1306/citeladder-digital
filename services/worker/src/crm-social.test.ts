import { createLogger } from "@citeladder/core";
import type { FlowStepDay } from "@citeladder/adapters/n8n";
import type { SocialPostRecord } from "@citeladder/adapters/postiz";
import type { CrmRecord } from "@citeladder/adapters/twenty";
import { cleanTablesFor, consentGate, contactKeyer } from "@citeladder/db";
import { testDatabaseUrl } from "@citeladder/db/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { newestConsentSet } from "./consent.ts";
import { NO_CRM_SOCIAL, pullCrmSocial, type CrmSocialSource, type FlowRecord } from "./crm-social.ts";
import { crmSocialSourcesFromEnv } from "./engine-sources.ts";
import { runJob } from "./jobs.ts";
import { createDemoClient, demoDeps, TEST_CONTACT_SECRET, type DemoClient } from "./test-support.ts";

const adminUrl = testDatabaseUrl();
const SINCE = new Date("2026-11-26T18:30:00Z");
const logger = createLogger("crm-social-test", () => undefined);

function crm(records: readonly CrmRecord[]): CrmSocialSource["contacts"] {
  return async function* () {
    yield* records;
  };
}

function social(records: readonly SocialPostRecord[], seen: Date[] = []): CrmSocialSource["social"] {
  return async function* (since) {
    seen.push(since);
    yield* records;
  };
}

function post(postId: string, stats: SocialPostRecord["stats"]): SocialPostRecord {
  return {
    kind: "post",
    postId,
    channel: "instagram",
    state: "PUBLISHED",
    scheduledAt: "2026-11-28T05:30:00.000Z",
    publishedAt: "2026-11-28T05:30:00.000Z",
    stats,
  };
}

describe.skipIf(adminUrl === undefined)("pull_engines from Twenty and Postiz", () => {
  let demo: DemoClient;
  let key: (value: string) => string;

  beforeAll(async () => {
    demo = await createDemoClient(adminUrl ?? "");
    key = contactKeyer(TEST_CONTACT_SECRET, demo.clientId);
  });

  afterAll(async () => {
    await demo.database.close();
  });

  it("syncs consent newest-first and segment memberships, keeping order history and engine reach", async () => {
    const tables = cleanTablesFor(demo.clientId);
    const { db } = demo.database;
    await db.insert(tables.contacts).values([
      {
        contactKey: key("meera@example.test"),
        emailOptIn: true,
        waOptIn: true,
        consentAt: new Date("2026-11-01T00:00:00Z"),
        consentSource: "shopify",
        ordersCount: 4,
        spentPaise: 1_200_000,
        city: "Pune",
      },
      {
        contactKey: key("+919810000003"),
        emailOptIn: false,
        waOptIn: false,
        consentAt: new Date("2026-12-02T00:00:00Z"),
        consentSource: "chatwoot_stop",
        ordersCount: 1,
      },
    ]);
    await db.insert(tables.segments).values({ segmentId: "wholesale_buyers", name: "Old", emailReachable: 900 });
    const records: CrmRecord[] = [
      {
        kind: "contact",
        contactKey: key("meera@example.test"),
        emailOptIn: false,
        waOptIn: true,
        consentAt: "2026-12-03T08:00:00.000Z",
        consentSource: "listmonk_unsubscribe",
        segments: ["wholesale_buyers"],
      },
      {
        kind: "contact",
        contactKey: key("+919810000003"),
        emailOptIn: false,
        waOptIn: true,
        consentAt: "2026-11-15T09:00:00.000Z",
        consentSource: "whatsapp_keyword",
        segments: [],
      },
      {
        kind: "contact",
        contactKey: key("kabir@example.test"),
        emailOptIn: false,
        waOptIn: false,
        consentAt: null,
        consentSource: null,
        segments: ["wholesale_buyers"],
      },
      {
        kind: "segment",
        segmentId: "wholesale_buyers",
        name: "Wholesale buyers",
        rule: { kind: "filters", filters: [{ field: "jobTitle", subField: null, operand: "CONTAINS", value: "x" }] },
        size: 2,
      },
    ];
    const source = { contacts: crm(records), social: null, flows: null, leads: null, formLeads: null };

    await expect(pullCrmSocial(db, tables, { source, since: SINCE, logger })).resolves.toEqual({
      kind: "synced",
      contacts: 3,
      segments: 1,
      socialPosts: "not_configured",
      flowSteps: "not_configured",
    });

    const contacts = new Map((await db.select().from(tables.contacts)).map((row) => [row.contactKey, row]));
    expect(contacts.get(key("meera@example.test"))).toMatchObject({
      emailOptIn: false,
      waOptIn: true,
      consentSource: "listmonk_unsubscribe",
      ordersCount: 4,
      city: "Pune",
      segments: ["wholesale_buyers"],
    });
    expect(contacts.get(key("+919810000003"))).toMatchObject({ waOptIn: false, consentSource: "chatwoot_stop" });
    expect(contacts.get(key("kabir@example.test"))).toMatchObject({ emailOptIn: false, consentAt: null });
    const [segment] = await db.select().from(tables.segments);
    expect(segment).toMatchObject({ name: "Wholesale buyers", size: 2, emailReachable: 900 });
  });

  it("keeps a newer engine opt-out when the Shopify refresh writes an older opt-in", async () => {
    const tables = cleanTablesFor(demo.clientId);
    const { db } = demo.database;
    const upsertFromShopify = (contactKey: string) =>
      db
        .insert(tables.contacts)
        .values({ contactKey, emailOptIn: true, consentAt: new Date("2026-11-20T00:00:00Z"), consentSource: "shopify" })
        .onConflictDoUpdate({ target: tables.contacts.contactKey, set: newestConsentSet(tables.contacts, "shopify") });
    await upsertFromShopify(key("meera@example.test"));
    const [kept] = await db
      .select()
      .from(tables.contacts)
      .where(eq(tables.contacts.contactKey, key("meera@example.test")));
    expect(kept).toMatchObject({ emailOptIn: false, consentSource: "listmonk_unsubscribe" });
    await db.insert(tables.contacts).values({
      contactKey: key("shop@example.test"),
      consentAt: new Date("2026-11-25T00:00:00Z"),
      consentSource: "shopify",
    });
    await upsertFromShopify(key("shop@example.test"));
    const [own] = await db
      .select()
      .from(tables.contacts)
      .where(eq(tables.contacts.contactKey, key("shop@example.test")));
    expect(own).toMatchObject({ emailOptIn: true, consentAt: new Date("2026-11-20T00:00:00Z") });
  });

  it("counts audience members without stored consent, unknown contacts included", async () => {
    const gate = consentGate({ db: demo.database.db, tables: cleanTablesFor(demo.clientId), contactKey: key });
    await expect(gate.withoutWhatsappConsent(["+91 98100 00003", "+919810000003"])).resolves.toBe(1);
    await expect(
      gate.withoutEmailConsent(["shop@example.test", "MEERA@example.test", "new@example.test"]),
    ).resolves.toBe(2);
    await expect(gate.withoutEmailConsent([])).resolves.toBe(0);
  });

  it("stores Postiz posts, replacing stats only when they were measured", async () => {
    const tables = cleanTablesFor(demo.clientId);
    const { db } = demo.database;
    const seen: Date[] = [];
    const first = {
      contacts: null,
      flows: null,
      leads: null,
      formLeads: null,
      social: social([post("cm-p1", { kind: "measured", reach: 1_840, clicks: 75 })]),
    };
    await pullCrmSocial(db, tables, { source: first, since: SINCE, logger });
    const later = {
      contacts: null,
      flows: null,
      leads: null,
      formLeads: null,
      social: social(
        [post("cm-p1", { kind: "not_fetched" }), post("cm-p2", { kind: "measured", reach: null, clicks: 3 })],
        seen,
      ),
    };
    await expect(pullCrmSocial(db, tables, { source: later, since: SINCE, logger })).resolves.toMatchObject({
      socialPosts: 2,
      contacts: "not_configured",
    });
    expect(seen).toEqual([SINCE]);
    const rows = new Map((await db.select().from(tables.socialPosts)).map((row) => [row.postId, row]));
    expect(rows.get("cm-p1")).toMatchObject({ channel: "instagram", reach: 1_840, clicks: 75 });
    expect(rows.get("cm-p2")).toMatchObject({ reach: null, clicks: 3 });
  });

  it("counts a misconfigured Twenty URL as a failed pull instead of failing the job", async () => {
    const sources = crmSocialSourcesFromEnv(
      { TWENTY_BASE_URL: "not a url", [`TWENTY_API_KEY_${demo.clientId.toUpperCase()}`]: "k" },
      { fetch, logger, now: () => SINCE, contactKeySecret: TEST_CONTACT_SECRET },
    );
    const source = sources({ clientId: demo.clientId, timeZone: "Asia/Kolkata" });
    await expect(
      pullCrmSocial(demo.database.db, cleanTablesFor(demo.clientId), { source, since: SINCE, logger }),
    ).resolves.toEqual({
      kind: "synced",
      contacts: "failed",
      segments: "failed",
      socialPosts: "not_configured",
      flowSteps: "not_configured",
    });
  });

  it("records a failed engine and still syncs the other one", async () => {
    const tables = cleanTablesFor(demo.clientId);
    const broken = {
      contacts: async function* (): AsyncGenerator<CrmRecord> {
        yield* [];
        throw new Error("twenty is down");
      },
      social: social([post("cm-p9", { kind: "not_fetched" })]),
      flows: null,
      leads: null,
      formLeads: null,
    };
    await expect(pullCrmSocial(demo.database.db, tables, { source: broken, since: SINCE, logger })).resolves.toEqual({
      kind: "synced",
      contacts: "failed",
      segments: "failed",
      socialPosts: 1,
      flowSteps: "not_configured",
    });
  });

  it("runs from pull_engines when only CRM and social are configured", async () => {
    const deps = {
      ...demoDeps(demo),
      engineFixtures: () => null,
      crmSocialSources: () => ({
        contacts: null,
        social: social([post("cm-p3", { kind: "not_fetched" })]),
        flows: null,
        leads: null,
        formLeads: null,
      }),
      enqueue: () => Promise.resolve(),
      followUp: () => Promise.resolve(),
    };
    await expect(
      runJob(deps, { name: "pull_engines", id: "pull-crm", payload: { clientId: demo.clientId }, retried: false }),
    ).resolves.toEqual({
      contacts: "not_configured",
      segments: "not_configured",
      socialPosts: 1,
      flowSteps: "not_configured",
      result: "synced",
    });
    const none = { ...deps, crmSocialSources: () => NO_CRM_SOCIAL };
    await expect(
      runJob(none, { name: "pull_engines", id: "pull-none", payload: { clientId: demo.clientId }, retried: false }),
    ).resolves.toEqual({ skipped: "no messaging engine is configured for this client" });
  });

  it("stores n8n flow step days and replaces their counts on the next pull, keeping attributed orders", async () => {
    const tables = cleanTablesFor(demo.clientId);
    const { db } = demo.database;
    const day = (entered: number, completed: number): FlowStepDay => ({
      kind: "step_day",
      flowRef: "abandoned_checkout:cart_abandoners",
      stepRef: "WhatsApp reminder",
      date: "2026-11-28",
      entered,
      completed,
    });
    const flows = (rows: readonly FlowRecord[]): CrmSocialSource["flows"] =>
      async function* () {
        yield* rows;
      };
    const long = { ...day(1, 1), stepRef: "x".repeat(200) };
    const first = { contacts: null, social: null, flows: flows([day(3, 2), long]), leads: null, formLeads: null };
    await expect(pullCrmSocial(db, tables, { source: first, since: SINCE, logger })).resolves.toMatchObject({
      flowSteps: 1,
    });
    await db.update(tables.flowStepsDaily).set({ orders: 2, revenuePaise: 150_000 });
    const later = { contacts: null, social: null, flows: flows([day(5, 4)]), leads: null, formLeads: null };
    await pullCrmSocial(db, tables, { source: later, since: SINCE, logger });
    expect(await db.select().from(tables.flowStepsDaily)).toEqual([
      {
        flowRef: "abandoned_checkout:cart_abandoners",
        stepRef: "WhatsApp reminder",
        date: "2026-11-28",
        entered: 5,
        completed: 4,
        orders: 2,
        revenuePaise: 150_000,
      },
    ]);
  });

  it("stores the flows n8n lists for the client with their on/off state and params, dropping deleted ones", async () => {
    const tables = cleanTablesFor(demo.clientId);
    const { db } = demo.database;
    const listed = (active: boolean, offerCode: string): FlowRecord => ({
      kind: "flows",
      flows: [
        {
          workflowId: "wf-1",
          flowRef: "abandoned_checkout:checkout_no_order_7d",
          name: "Abandoned checkout",
          active,
          template: "abandoned_checkout",
          params: { offer_code: offerCode },
          webhookPath: null,
        },
      ],
    });
    const source = (record: FlowRecord): CrmSocialSource => ({
      contacts: null,
      social: null,
      flows: async function* () {
        yield record;
      },
      leads: null,
      formLeads: null,
    });
    await pullCrmSocial(db, tables, { source: source(listed(true, "CART5")), since: SINCE, logger });
    await pullCrmSocial(db, tables, { source: source(listed(false, "CART7")), since: SINCE, logger });
    await db
      .insert(tables.flows)
      .values({ flowRef: "win_back:lapsed", workflowId: "wf-gone", name: "Old", active: true });
    await pullCrmSocial(db, tables, { source: source(listed(false, "CART7")), since: SINCE, logger });
    expect(await db.select().from(tables.flows)).toMatchObject([
      {
        flowRef: "abandoned_checkout:checkout_no_order_7d",
        workflowId: "wf-1",
        active: false,
        params: { offer_code: "CART7" },
      },
    ]);
    await pullCrmSocial(db, tables, { source: source({ kind: "flows", flows: [] }), since: SINCE, logger });
    expect(await db.select().from(tables.flows)).toEqual([]);
  });
});

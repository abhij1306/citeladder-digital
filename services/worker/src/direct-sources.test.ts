import { generateKeyPairSync } from "node:crypto";
import {
  clientEnvName,
  createLogger,
  directCredentialsSchema,
  SECRET_PREFIXES,
  SHOPIFY_WEBHOOK_SECRET_PREFIX,
  type DirectSource,
} from "@citeladder/core";
import {
  cleanObject,
  createClient,
  deleteSecret,
  directSource,
  loadSecrets,
  putSecret,
  removeDirectSource,
  saveDirectSource,
  schema,
  publicSealingKey,
  secretBox,
  secretSealer,
} from "@citeladder/db";
import { createTestDatabase, testDatabaseUrl, type TestDatabase } from "@citeladder/db/testing";
import { countRaw, directDepsFromEnv, type AirbyteSyncs } from "@citeladder/ingest";
import { createApp, createStore, type MockStore } from "@citeladder/mocks-server";
import { UnrecoverableError } from "bullmq";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { directProbe } from "./direct-sources.ts";
import { runJob, type FollowUp, type JobDeps } from "./jobs.ts";
import { demoDeps, inlineDeps, runInline, TEST_NOW } from "./test-support.ts";

const adminUrl = testDatabaseUrl();
const KEY = "test-only-app-encryption-key-0123456789";
const box = secretBox(KEY);
const consoleSealer = secretSealer(publicSealingKey(KEY));
const { privateKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" },
});
const KEY_FILE = JSON.stringify({
  type: "service_account",
  client_email: "loader@agency.iam.gserviceaccount.com",
  private_key: privateKey,
});
const SECRET_VALUES = ["shopify-client-secret", "EAAB-meta-token", "BEGIN PRIVATE KEY"];

const credentials = (input: unknown) => directCredentialsSchema.parse(input);

const comparable = (clientId: string) => ({
  orders: sql`select order_id, created_at, total_paise, discount_paise, discount_codes, landing_site, utm_campaign, referrer_domain, customer_key is null as guest, financial_status, cancelled_at from ${cleanObject(clientId, "orders")} order by order_id`,
  lines: sql`select * from ${cleanObject(clientId, "order_lines")} order by order_id, line_no`,
  products: sql`select product_id, title, handle, mrp_paise, stock, status, image_url from ${cleanObject(clientId, "products")} order by product_id`,
  contacts: sql`select email_opt_in, wa_opt_in, consent_at, orders_count, spent_paise, city, count(*) as people from ${cleanObject(clientId, "contacts")} group by 1, 2, 3, 4, 5, 6 order by 1, 2, 3, 4, 5, 6`,
  campaigns: sql`select platform, campaign_id, name, objective, status, daily_budget_paise from ${cleanObject(clientId, "campaigns")} order by 1, 2`,
  adDays: sql`select platform, campaign_id, date, sum(spend_paise) as spend, sum(impressions) as impressions, sum(clicks) as clicks, sum(platform_orders) as orders, sum(platform_revenue_paise) as revenue, max(impression_share_lost_budget) as lost from ${cleanObject(clientId, "ad_daily")} group by 1, 2, 3 order by 1, 2, 3`,
});

describe.skipIf(adminUrl === undefined)("accounts connected in the Console", () => {
  let database: TestDatabase;
  let store: MockStore;
  let direct: string;
  let fixture: string;
  let followed: FollowUp[];
  let logged: string[];

  function deps(options: { readonly inline: boolean; readonly slow?: boolean } = { inline: true }): JobDeps {
    const app = createApp(store, { googlePageRows: 200 });
    const base = {
      ...demoDeps({ database, clientId: fixture }),
      direct: {
        access: {
          ...directDepsFromEnv(
            {
              SHOPIFY_API_BASE: "http://mocks.test/shopify",
              META_GRAPH_BASE_URL: "http://mocks.test/meta/v27.0",
              GOOGLE_ADS_API_BASE: "http://mocks.test/google-ads/v26",
              GOOGLE_OAUTH_TOKEN_URL: "http://mocks.test/google/oauth2/token",
            },
            {
              db: database.db,
              box,
              fetch: async (url, init) => app.request(url, init),
              logger: createLogger("direct-test", (line) => logged.push(line)),
              now: () => TEST_NOW,
            },
          ),
        },
        seededOnly: () => false,
      },
    };
    const quick = {
      ...base,
      direct: {
        ...base.direct,
        access: {
          ...base.direct.access,
          http: { ...base.direct.access.http, retry: { attempts: 2, baseDelayMs: 1, sleep: () => Promise.resolve() } },
        },
      },
    };
    if (options.inline) return inlineDeps(quick);
    return {
      ...quick,
      enqueue: () => Promise.resolve(),
      followUp: (job) => {
        followed.push(job);
        return Promise.resolve();
      },
    };
  }

  const connect = (clientId: string, input: unknown) =>
    saveDirectSource(database.db, {
      box: consoleSealer,
      clientId,
      credentials: credentials(input),
      actor: "admin@agency.test",
    });
  const test = (worker: JobDeps, input: { readonly clientId: string; readonly source: DirectSource }) =>
    runJob(worker, { name: "test_source", id: `test-${input.source}`, payload: input, retried: false });
  const pull = (
    worker: JobDeps,
    input: { readonly clientId: string; readonly source: DirectSource; readonly id: string },
  ) =>
    runJob(worker, {
      name: "pull_source",
      id: input.id,
      payload: { clientId: input.clientId, source: input.source, root: "root", part: 0 },
      retried: false,
    });
  const connectionOf = async (clientId: string, kind: "shopify" | "meta_ads" | "google_ads") => {
    const [row] = await database.db
      .select()
      .from(schema.connections)
      .where(and(eq(schema.connections.clientId, clientId), eq(schema.connections.kind, kind)));
    return row;
  };
  const newClient = async (name: string) => {
    const slug = `${database.prefix}_${name}`;
    await createClient(database.db, { client: { slug, name }, actor: "test" });
    return slug;
  };

  const SHOPIFY = {
    source: "shopify",
    auth: "app",
    account: "https://Demo-Home.myshopify.com/admin",
    clientId: "app-client-id",
    clientSecret: "shopify-client-secret",
  };
  const meta = () => ({
    source: "facebook_marketing",
    auth: "token",
    account: store.state().data.accounts.metaAdAccountId,
    token: "EAAB-meta-token",
  });
  const google = () => ({
    source: "google_ads",
    auth: "service_account",
    account: store.state().data.accounts.googleAdsCustomerId,
    managerId: "",
    key: KEY_FILE,
  });

  beforeAll(async () => {
    database = await createTestDatabase(adminUrl ?? "");
    direct = await newClient("direct");
    fixture = await newClient("fixture");
  });
  beforeEach(() => {
    store = createStore({ clock: () => TEST_NOW, scenario: "demo" });
    followed = [];
    logged = [];
  });
  afterAll(async () => {
    await database.close();
  });

  it("loads the same warehouse as Airbyte records, without leaking a credential", async () => {
    const worker = deps();
    for (const input of [SHOPIFY, meta(), google()]) {
      expect(await connect(direct, input)).toEqual({ kind: "saved" });
    }
    for (const source of ["shopify", "facebook_marketing", "google_ads"] as const) {
      expect(await test(worker, { clientId: direct, source }), source).toEqual({ test: "passed" });
    }
    await runInline({ database, clientId: fixture }, { names: ["ingest_shopify", "ingest_ads"] });

    const [loaded, expected] = [comparable(direct), comparable(fixture)];
    for (const table of ["orders", "lines", "products", "contacts", "campaigns", "adDays"] as const) {
      const rows = await database.db.execute(loaded[table]);
      expect(rows.length, table).toBeGreaterThan(0);
      expect([...rows], table).toEqual([...(await database.db.execute(expected[table]))]);
    }
    for (const kind of ["shopify", "meta_ads", "google_ads"] as const) {
      expect(await connectionOf(direct, kind)).toMatchObject({ state: "healthy", method: "direct", lastError: null });
    }

    const audit = JSON.stringify(await database.db.select().from(schema.auditLog));
    const rows = JSON.stringify([
      await database.db.select().from(schema.secrets),
      await database.db.select().from(schema.directSources),
      await database.db.select().from(schema.connections),
      await database.db.select().from(schema.sourceCursors),
    ]);
    expect(audit).toContain("connection.credentials_set");
    for (const secret of SECRET_VALUES) {
      expect(audit).not.toContain(secret);
      expect(rows).not.toContain(secret);
      expect(logged.join("\n")).not.toContain(secret);
    }
  }, 120_000);

  it("adds nothing on a second pull of unchanged data and one version for a changed record", async () => {
    const worker = deps();
    const name = { source: "facebook_marketing", stream: "ads_insights" };
    const before = await countRaw(database.db, direct, name);
    expect(await pull(worker, { clientId: direct, source: "facebook_marketing", id: "again" })).toEqual({ added: 0 });
    expect(await countRaw(database.db, direct, name)).toBe(before);

    const [changed] = store.state().data.meta.insights.filter((row) => row.date === "2026-11-28");
    store.update((state) => ({
      ...state,
      data: {
        ...state.data,
        meta: {
          ...state.data.meta,
          insights: state.data.meta.insights.map((row) => (row === changed ? { ...row, spendPaise: 1_234_500 } : row)),
        },
      },
    }));
    expect(await pull(worker, { clientId: direct, source: "facebook_marketing", id: "changed" })).toEqual({ added: 1 });
    const rows = await database.db.execute(
      sql`select spend_paise from ${cleanObject(direct, "ad_daily")} where platform = 'meta' and ad_id = ${changed?.adId ?? ""} and date = '2026-11-28'`,
    );
    expect(Number(rows[0]?.["spend_paise"])).toBe(1_234_500);
  }, 60_000);

  it("keeps its place when a platform limits it and carries on in a delayed job", async () => {
    const clientId = await newClient("limited");
    await connect(clientId, meta());
    const worker = deps({ inline: false });
    await test(worker, { clientId, source: "facebook_marketing" });
    expect(followed.map((job) => job.name)).toEqual(["pull_source"]);

    const app = createApp(store);
    let calls = 0;
    const limited: JobDeps = {
      ...worker,
      direct: worker.direct && {
        ...worker.direct,
        access: {
          ...worker.direct.access,
          http: {
            ...worker.direct.access.http,
            fetch: async (url, init) => {
              calls += 1;
              if (calls !== 5) return app.request(url, init);
              return Response.json(
                { error: { message: "User request limit reached", code: 80_004 } },
                {
                  status: 400,
                  headers: {
                    "x-business-use-case-usage": JSON.stringify({ 1: [{ estimated_time_to_regain_access: 180 }] }),
                  },
                },
              );
            },
          },
        },
      },
    };
    await expect(pull(limited, { clientId, source: "facebook_marketing", id: "part-0" })).resolves.toMatchObject({
      next: 1,
    });
    expect(followed.at(-1)).toMatchObject({ name: "pull_source", delayMs: 180 * 60_000, payload: { part: 1 } });
    expect(await directSource(database.db, { clientId, source: "facebook_marketing" })).toMatchObject({
      pullState: "running",
      pullNote: "Meta is limiting requests for this ad account",
    });
    const cursors = await database.db
      .select()
      .from(schema.sourceCursors)
      .where(eq(schema.sourceCursors.clientId, clientId));
    expect(cursors.map((cursor) => [cursor.stream, cursor.done]).toSorted()).toEqual([
      ["ads", true],
      ["ads_insights", false],
      ["campaigns", true],
    ]);

    const hourly = { name: "ingest_ads" as const, id: "hourly", payload: { clientId }, retried: false };
    await expect(runJob(limited, hourly)).resolves.toEqual({ facebook_marketing: "already loading" });

    calls = 100;
    await expect(pull(limited, { clientId, source: "facebook_marketing", id: "part-1" })).resolves.not.toHaveProperty(
      "next",
    );
    const insights = { source: "facebook_marketing", stream: "ads_insights" };
    expect(await countRaw(database.db, clientId, insights)).toBe(await countRaw(database.db, fixture, insights));
  }, 60_000);

  it("reports a refused token on the connection, hides the token and does not retry", async () => {
    const clientId = await newClient("refused");
    await connect(clientId, meta());
    const worker = deps({ inline: false });
    await test(worker, { clientId, source: "facebook_marketing" });
    const refusing: JobDeps = {
      ...worker,
      direct: worker.direct && {
        ...worker.direct,
        access: {
          ...worker.direct.access,
          http: {
            ...worker.direct.access.http,
            fetch: () =>
              Promise.resolve(
                Response.json(
                  { error: { message: "Malformed access token EAAB-meta-token", code: 190 } },
                  { status: 400 },
                ),
              ),
          },
        },
      },
    };
    await expect(pull(refusing, { clientId, source: "facebook_marketing", id: "refused" })).rejects.toThrow(
      UnrecoverableError,
    );
    const row = await connectionOf(clientId, "meta_ads");
    expect(row).toMatchObject({
      state: "attention",
      lastError: "Meta refused access: Malformed access token [hidden]",
    });
    const probe = directProbe({
      db: database.db,
      now: () => TEST_NOW,
      probe: () => Promise.reject(new Error("unused")),
    });
    const target = {
      clientId,
      kind: "meta_ads" as const,
      externalRef: row?.externalRef ?? "",
      timeZone: "Asia/Kolkata",
    };
    expect(await probe(target)).toMatchObject({ kind: "down" });
    await expect(test(refusing, { clientId, source: "facebook_marketing" })).resolves.toEqual({ test: "failed" });
    expect(await probe(target)).toMatchObject({ kind: "down" });
  });

  it("never loads with credentials that have not passed the test, even from a queued job", async () => {
    const clientId = await newClient("untested");
    await connect(clientId, SHOPIFY);
    const worker = deps({ inline: false });
    const queued = () => pull(worker, { clientId, source: "shopify", id: "queued" });
    const untested = { skipped: "the credentials have not passed the test" };
    await test(worker, { clientId, source: "shopify" });
    await connect(clientId, { ...SHOPIFY, clientSecret: "replaced-client-secret" });
    await expect(queued()).resolves.toEqual(untested);
    const refusing: JobDeps = {
      ...worker,
      direct: worker.direct && {
        ...worker.direct,
        access: {
          ...worker.direct.access,
          http: {
            ...worker.direct.access.http,
            fetch: () => Promise.resolve(new Response("{}", { status: 403 })),
          },
        },
      },
    };
    await expect(test(refusing, { clientId, source: "shopify" })).resolves.toEqual({ test: "failed" });
    await expect(queued()).resolves.toEqual(untested);
    expect(await countRaw(database.db, clientId, { source: "shopify", stream: "orders" })).toBeNull();
  });

  it("shows the pages it saved when a later request fails", async () => {
    const clientId = await newClient("partial");
    await connect(clientId, SHOPIFY);
    const worker = deps({ inline: false });
    await test(worker, { clientId, source: "shopify" });
    const refreshed: string[] = [];
    const app = createApp(store);
    const failing: JobDeps = {
      ...worker,
      enqueue: (name) => {
        refreshed.push(name);
        return Promise.resolve();
      },
      direct: worker.direct && {
        ...worker.direct,
        access: {
          ...worker.direct.access,
          http: {
            ...worker.direct.access.http,
            fetch: async (url, init) =>
              String(init?.body).includes("query Orders")
                ? new Response("{}", { status: 403 })
                : app.request(url, init),
          },
        },
      },
    };
    await expect(pull(failing, { clientId, source: "shopify", id: "partial" })).rejects.toThrow(UnrecoverableError);
    expect(await countRaw(database.db, clientId, { source: "shopify", stream: "products" })).toBeGreaterThan(0);
    expect(refreshed).toEqual(["refresh"]);
  });

  it("shows the pages it saved when the account is disconnected during the load", async () => {
    const clientId = await newClient("unplugged");
    await connect(clientId, SHOPIFY);
    const worker = deps({ inline: false });
    await test(worker, { clientId, source: "shopify" });
    const refreshed: string[] = [];
    const app = createApp(store);
    const unplugged: JobDeps = {
      ...worker,
      enqueue: (name) => {
        refreshed.push(name);
        return Promise.resolve();
      },
      direct: worker.direct && {
        ...worker.direct,
        access: {
          ...worker.direct.access,
          http: {
            ...worker.direct.access.http,
            fetch: async (url, init) => {
              if (String(init?.body).includes("query Orders")) {
                await removeDirectSource(database.db, { clientId, source: "shopify", actor: "admin@agency.test" });
              }
              return app.request(url, init);
            },
          },
        },
      },
    };
    await expect(pull(unplugged, { clientId, source: "shopify", id: "unplugged" })).resolves.toHaveProperty("skipped");
    expect(await countRaw(database.db, clientId, { source: "shopify", stream: "products" })).toBeGreaterThan(0);
    expect(refreshed).toEqual(["refresh"]);
  });

  it("still loads a Shopify app that was saved under the webhook secret's name", async () => {
    const clientId = await newClient("earlier");
    await connect(clientId, SHOPIFY);
    const actor = "admin@agency.test";
    const direct = clientEnvName({ prefix: SECRET_PREFIXES.shopifyClientSecret, clientSlug: clientId });
    const name = clientEnvName({ prefix: SHOPIFY_WEBHOOK_SECRET_PREFIX, clientSlug: clientId });
    await deleteSecret(database.db, { name: direct, actor });
    await putSecret(database.db, { box, name, value: SHOPIFY.clientSecret, actor, overwrite: "any" });
    await expect(test(deps({ inline: false }), { clientId, source: "shopify" })).resolves.toEqual({ test: "passed" });
  });

  it("names the fix when a saved credential was sealed for another key, and saving it again works", async () => {
    const clientId = await newClient("mismatch");
    await connect(clientId, SHOPIFY);
    const name = clientEnvName({ prefix: SECRET_PREFIXES.shopifyClientSecret, clientSlug: clientId });
    const stale = secretSealer(publicSealingKey(`${KEY}-other`));
    await putSecret(database.db, { box: stale, name, value: "x", actor: "admin@agency.test", overwrite: "any" });
    await test(deps({ inline: false }), { clientId, source: "shopify" });
    const row = await directSource(database.db, { clientId, source: "shopify" });
    expect(JSON.stringify(row)).toContain("Run deploy/upgrade.sh on the server");
    await connect(clientId, SHOPIFY);
    await expect(test(deps({ inline: false }), { clientId, source: "shopify" })).resolves.toEqual({ test: "passed" });
  });

  it("keeps the spend and the name of a campaign deleted in Meta", async () => {
    const clientId = await newClient("deleted");
    const { meta: before } = store.state().data;
    const spent = new Set(before.insights.map((row) => row.adId));
    const gone = before.ads.find((ad) => spent.has(ad.id))?.campaignId ?? "";
    const campaigns = before.campaigns.map((row) => (row.id === gone ? { ...row, status: "DELETED" as const } : row));
    store.update((state) => ({ ...state, data: { ...state.data, meta: { ...before, campaigns } } }));
    await connect(clientId, meta());
    await test(deps(), { clientId, source: "facebook_marketing" });
    const [row] = await database.db.execute(
      sql`select c.name, c.status, sum(d.spend_paise) as spend from ${cleanObject(clientId, "campaigns")} c join ${cleanObject(clientId, "ad_daily")} d using (platform, campaign_id) where campaign_id = ${gone} group by 1, 2`,
    );
    expect(row).toMatchObject({ name: before.campaigns.find((entry) => entry.id === gone)?.name });
    expect(Number(row?.["spend"])).toBeGreaterThan(0);
    expect(row?.["status"]).toBe("ended");
  }, 60_000);

  it("never loads a source that Airbyte loads", async () => {
    const clientId = await newClient("airbyte");
    await connect(clientId, meta());
    const syncs: AirbyteSyncs = {
      loads: ({ target }) => target === "ads",
      start: () => Promise.resolve({ kind: "skipped", reason: "airbyte ran" }),
      status: () => Promise.reject(new Error("unused")),
    };
    const worker: JobDeps = { ...deps({ inline: false }), tracking: { kind: "airbyte", syncs } };
    await expect(
      runJob(worker, { name: "ingest_ads", id: "hourly", payload: { clientId }, retried: false }),
    ).resolves.toEqual({ skipped: "airbyte ran" });
    await expect(test(worker, { clientId, source: "facebook_marketing" })).resolves.toEqual({ test: "failed" });
    await expect(pull(worker, { clientId, source: "facebook_marketing", id: "blocked" })).resolves.toHaveProperty(
      "skipped",
    );
    expect((await connectionOf(clientId, "meta_ads"))?.lastError).toContain("Airbyte already loads");
  });

  it("lets one pull run at a time and starts scheduled pulls only for tested accounts", async () => {
    const clientId = await newClient("lease");
    await connect(clientId, SHOPIFY);
    const worker = deps({ inline: false });
    const schedule = () =>
      runJob(worker, { name: "ingest_shopify", id: "hourly", payload: { clientId }, retried: false });
    await expect(schedule()).resolves.toEqual({ shopify: "testing" });
    await test(worker, { clientId, source: "shopify" });
    await expect(schedule()).resolves.toEqual({ shopify: "started" });
    await database.db
      .update(schema.directSources)
      .set({
        leaseHolder: "other",
        leaseUntil: sql`now() + interval '5 minutes'`,
        pullState: "running",
        progressAt: sql`now()`,
      })
      .where(eq(schema.directSources.clientId, clientId));
    await expect(pull(worker, { clientId, source: "shopify", id: "second" })).resolves.toEqual({
      skipped: "another pull is running",
    });
    await expect(schedule()).resolves.toEqual({ shopify: "already loading" });
  });

  it("keeps one account per platform and removes its credentials on disconnect", async () => {
    const clientId = await newClient("swap");
    await connect(clientId, meta());
    expect(await connect(clientId, { ...meta(), account: "999" })).toMatchObject({ kind: "other_account" });
    const actor = "admin@agency.test";
    expect(await removeDirectSource(database.db, { clientId, source: "facebook_marketing", actor })).toBe(true);
    const stored = await loadSecrets(database.db, box);
    expect(Object.keys(stored.values).filter((name) => name.endsWith("_SWAP"))).toEqual([]);
    expect((await connectionOf(clientId, "meta_ads"))?.state).toBe("off");
    expect(await connect(clientId, { ...meta(), account: "999" })).toEqual({ kind: "saved" });
  });
});

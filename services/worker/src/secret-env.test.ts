import { createLogger } from "@citeladder/core";
import { deleteSecret, INSTALL_ACTOR, putSecret, secretBox, serviceKeyDates } from "@citeladder/db";
import { createTestDatabase, testDatabaseUrl, type TestDatabase } from "@citeladder/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { importLines, withStoredSecrets } from "./secret-env.ts";
import { writerSourcesFromEnv } from "./writers/sources.ts";

const KEY = "test-only-app-encryption-key-0123456789";
const logger = createLogger("secret-env-test", () => undefined);

describe("token import lines", () => {
  it("keeps only platform and engine tokens with a value, unquoting .env values", () => {
    const env = [
      "LISTMONK_API_USER='citeladder-api'",
      'LISTMONK_API_TOKEN="tok"',
      "LISTMONK_BASE_URL=http://127.0.0.1:9000",
      "TWENTY_API_KEY_DEMO=abc=def",
      "LISTMONK_API_TOKEN=later",
      "TWENTY_APP_SECRET=engine-signing-key",
      "CHATWOOT_SECRET_KEY_BASE=engine-signing-key",
      "META_ACCESS_TOKEN_DEMO=",
      "META_ACCESS_TOKEN_TOKEN_STORE=meta",
      "META_AD_ACCOUNT_TOKEN_STORE=act_1",
      "CHATWOOT_ACCOUNT_ID_API_KEY_SHOP=7",
      "DATABASE_URL=postgres://x",
      "APP_ENCRYPTION_KEY=k",
      "# comment",
    ].join("\n");
    expect(importLines(env)).toEqual([
      ["LISTMONK_API_USER", "citeladder-api"],
      ["LISTMONK_API_TOKEN", "later"],
      ["TWENTY_API_KEY_DEMO", "abc=def"],
      ["META_ACCESS_TOKEN_TOKEN_STORE", "meta"],
    ]);
  });
});

const adminUrl = testDatabaseUrl();

describe.skipIf(adminUrl === undefined)("stored secrets in the worker environment", () => {
  let database: TestDatabase;

  beforeAll(async () => {
    database = await createTestDatabase(adminUrl ?? "");
    const box = secretBox(KEY);
    const put = (name: string, value: string) =>
      putSecret(database.db, { box, name, value, actor: "test", overwrite: "any" });
    await put("META_ACCESS_TOKEN_DEMO", "stored-token");
    await put("DATABASE_URL_OVERRIDE", "postgres://attacker");
    await put("LISTMONK_API_TOKEN", "stored-listmonk");
  });

  afterAll(async () => {
    await database.close();
  });

  it("fills missing platform tokens from the store, keeps set ones and never other names", async () => {
    const env = { APP_ENCRYPTION_KEY: KEY, LISTMONK_API_TOKEN: "env-listmonk", DATABASE_URL: "postgres://real" };
    const merged = await withStoredSecrets(database.db, { env, logger });
    expect(merged["META_ACCESS_TOKEN_DEMO"]).toBe("stored-token");
    expect(merged["LISTMONK_API_TOKEN"]).toBe("env-listmonk");
    expect(merged["DATABASE_URL"]).toBe("postgres://real");
    expect(merged).not.toHaveProperty("DATABASE_URL_OVERRIDE");
  });

  it("uses the environment alone without a key, and skips tokens sealed under another key", async () => {
    const env = { META_ACCESS_TOKEN_DEMO: "env-token" };
    expect(await withStoredSecrets(database.db, { env, logger })).toBe(env);
    const rotated = await withStoredSecrets(database.db, {
      env: { ...env, APP_ENCRYPTION_KEY: `${KEY}-other` },
      logger,
    });
    expect(rotated["META_ACCESS_TOKEN_DEMO"]).toBe("env-token");
  });

  it("sends the key saved last, without a restart, and leaves the Meta feed alone when it cannot be opened", async () => {
    const { db } = database;
    const box = secretBox(KEY);
    const name = "SEARCHAPI_API_KEY";
    const sent: (string | null)[] = [];
    const errors: string[] = [];
    const competitorPulls = (reader = box) =>
      writerSourcesFromEnv(
        { META_AD_LIBRARY_TOKEN: "meta", META_GRAPH_BASE_URL: "https://graph.test/v27.0" },
        {
          db,
          box: reader,
          settings: {
            fetch: (_url, init) => {
              sent.push(new Headers(init?.headers).get("authorization"));
              return Promise.resolve(Response.json({ search_information: { total_results: 0 }, ads: [] }));
            },
            logger: createLogger("service-keys-test", (line) => errors.push(line)),
            now: () => new Date(),
          },
          contactKeySecret: "x".repeat(16),
          fixtureClient: () => false,
        },
      ).competitorPulls;
    const pulls = competitorPulls();
    const pull = async () => {
      const provider = (await pulls()).find((source) => source.kind === "provider");
      const rival = { id: "rival", name: "Rival", fbPageId: "300000000001" };
      const window = { since: "2026-08-01", now: new Date("2026-11-30T06:00:00Z"), timeZone: "Asia/Kolkata" };
      return (await provider?.pull(rival, window))?.kind;
    };
    const save = (value: string) => putSecret(db, { box, name, value, actor: "admin@example.com", overwrite: "any" });
    expect(await pull()).toBe("skipped");
    await save("first-key");
    await pull();
    await save("second-key");
    await pull();
    expect(sent).toEqual(["Bearer first-key", "Bearer second-key"]);
    expect((await serviceKeyDates(db)).get(name)).toBeInstanceOf(Date);
    const started = await withStoredSecrets(db, { env: { APP_ENCRYPTION_KEY: KEY }, logger });
    expect(started[name]).toBeUndefined();

    const states = (await competitorPulls(secretBox(`${KEY}-rotated`))()).map(({ kind, state }) => [kind, state.kind]);
    expect(Object.fromEntries(states)).toMatchObject({ meta_api: "enabled", provider: "disabled" });
    expect(errors.join()).toContain(name);
    await deleteSecret(db, { name, actor: "admin@example.com" });
    expect(await pull()).toBe("skipped");
    expect(sent).toHaveLength(2);
  });

  it("keeps a key saved in the Console when an upgrade imports another one", async () => {
    const box = secretBox(KEY);
    const write = { box, name: "SEARCHAPI_API_KEY" };
    const { db } = database;
    await putSecret(db, { ...write, value: "same-key", actor: INSTALL_ACTOR, overwrite: "imported_only" });
    await putSecret(db, { ...write, value: "same-key", actor: "admin@example.com", overwrite: "any" });
    const imported = { ...write, value: "other-key", actor: INSTALL_ACTOR, overwrite: "imported_only" as const };
    expect(await putSecret(db, imported)).toBe("kept");
  });
});

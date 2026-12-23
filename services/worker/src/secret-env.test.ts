import { createLogger } from "@citeladder/core";
import { deleteSecret, loadServiceKeys, putSecret, secretBox, serviceKeyDates } from "@citeladder/db";
import { createTestDatabase, testDatabaseUrl, type TestDatabase } from "@citeladder/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { importLines, withStoredSecrets } from "./secret-env.ts";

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

  it("reads a service key when it is needed, so saving or removing one needs no restart", async () => {
    const { db } = database;
    const box = secretBox(KEY);
    const name = "SEARCHAPI_API_KEY";
    expect(await loadServiceKeys(db, box)).toEqual({});
    await putSecret(db, { box, name, value: "searchapi-key", actor: "admin@example.com", overwrite: "any" });
    expect(await loadServiceKeys(db, box)).toEqual({ [name]: "searchapi-key" });
    expect((await serviceKeyDates(db)).get(name)).toBeInstanceOf(Date);
    const started = await withStoredSecrets(db, { env: { APP_ENCRYPTION_KEY: KEY }, logger });
    expect(started[name]).toBeUndefined();
    await deleteSecret(db, { name, actor: "admin@example.com" });
    expect(await loadServiceKeys(db, box)).toEqual({});
  });
});

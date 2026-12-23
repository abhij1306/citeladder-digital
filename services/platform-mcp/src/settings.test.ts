import { createLogger } from "@citeladder/core";
import { createClient, directSource, putSecret, recordSourceTest, saveDirectSource, secretBox } from "@citeladder/db";
import { createTestDatabase, testDatabaseUrl, type TestDatabase } from "@citeladder/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cachedSettings, isGatewaySecretName, storedSecretsLoader } from "./settings.ts";

const adminUrl = testDatabaseUrl();
const logger = createLogger("test", () => undefined);

describe("gateway secret names", () => {
  it("takes only platform read tokens, never engine or other tokens", () => {
    for (const name of [
      "META_ACCESS_TOKEN_ACME",
      "GOOGLE_ADS_REFRESH_TOKEN_ACME",
      "GA4_CLIENT_SECRET",
      "CITELADDER_API_TOKEN",
    ]) {
      expect(isGatewaySecretName(name), name).toBe(true);
    }
    for (const name of ["LISTMONK_API_KEY", "CHATWOOT_API_TOKEN", "SHOPIFY_API_TOKEN_ACME", "MEDIA_API_KEY"]) {
      expect(isGatewaySecretName(name), name).toBe(false);
    }
  });

  it("keeps the environment when stored tokens cannot be read", async () => {
    const source = cachedSettings({
      env: { A: "1" },
      load: () => Promise.reject(new Error("db down")),
      ttlMs: 1_000,
      logger,
    });
    expect(await source()).toEqual({ A: "1" });
  });
});

describe.skipIf(adminUrl === undefined)("stored platform tokens", () => {
  let database: TestDatabase;
  const box = secretBox("k".repeat(32));

  beforeAll(async () => {
    database = await createTestDatabase(adminUrl ?? "");
    const put = (name: string, value: string) =>
      putSecret(database.db, { box, name, value, actor: "test", overwrite: "any" });
    await put("GOOGLE_ADS_REFRESH_TOKEN_ACME", "stored-refresh");
    await put("META_ACCESS_TOKEN_ACME", "stored-meta");
    await put("LISTMONK_API_KEY", "engine-key");
  });

  afterAll(() => database.close());

  it("opens the sealed platform tokens, lets the environment win and caches for the TTL", async () => {
    let clock = 0;
    const source = cachedSettings({
      env: { META_ACCESS_TOKEN_ACME: "from-env" },
      load: storedSecretsLoader(database.db, { box, logger }),
      ttlMs: 1_000,
      logger,
      now: () => clock,
    });
    const first = await source();
    expect(first["GOOGLE_ADS_REFRESH_TOKEN_ACME"]).toBe("stored-refresh");
    expect(first["META_ACCESS_TOKEN_ACME"]).toBe("from-env");
    expect(first["LISTMONK_API_KEY"]).toBeUndefined();
    await putSecret(database.db, {
      box,
      name: "GOOGLE_ADS_REFRESH_TOKEN_ACME",
      value: "rotated",
      actor: "test",
      overwrite: "any",
    });
    expect((await source())["GOOGLE_ADS_REFRESH_TOKEN_ACME"]).toBe("stored-refresh");
    clock = 2_000;
    expect((await source())["GOOGLE_ADS_REFRESH_TOKEN_ACME"]).toBe("rotated");
  });

  it("uses the account and token entered in the Console before the environment", async () => {
    const clientId = `${database.prefix}_direct`;
    const slug = clientId.toUpperCase();
    await createClient(database.db, { client: { slug: clientId, name: "Direct" }, actor: "test" });
    await saveDirectSource(database.db, {
      box,
      clientId,
      actor: "admin@example.test",
      credentials: {
        source: "facebook_marketing",
        auth: "token",
        account: "act_200",
        token: "console-token",
        pageId: null,
      },
    });
    const env = {
      [`META_ACCESS_TOKEN_${slug}`]: "old",
      [`META_AD_ACCOUNT_${slug}`]: "act_1",
      [`META_PAGE_ID_${slug}`]: "9",
    };
    const load = storedSecretsLoader(database.db, { box, logger });
    const read = cachedSettings({ env, load, ttlMs: 0, logger });
    const row = await directSource(database.db, { clientId, source: "facebook_marketing" });
    if (row === null) throw new Error("not connected");
    const tested = (state: "ok" | "failed") =>
      recordSourceTest(database.db, {
        ...row,
        test: { steps: [{ name: "Currency", state, detail: "" }] },
        at: new Date(),
      });
    const refused = {
      [`META_ACCESS_TOKEN_${slug}`]: "",
      [`META_AD_ACCOUNT_${slug}`]: "",
      [`META_PAGE_ID_${slug}`]: "",
    };
    expect(await read()).toMatchObject(refused);
    await tested("failed");
    expect(await read()).toMatchObject(refused);
    await tested("ok");
    expect(await read()).toMatchObject({
      [`META_ACCESS_TOKEN_${slug}`]: "console-token",
      [`META_AD_ACCOUNT_${slug}`]: "act_200",
      [`META_PAGE_ID_${slug}`]: "",
      META_GRAPH_BASE_URL: "https://graph.facebook.com/v27.0",
    });
  });
});

import type { ConnectedGenerator } from "@citeladder/core";
import { mediaGeneratorConfig, schema, secretBox } from "@citeladder/db";
import { createTestDatabase, testDatabaseUrl, type TestDatabase } from "@citeladder/db/testing";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { storedSecretReader } from "./ads/worker.ts";
import { applyMediaGenerator, sealGeneratorToken, type GeneratorStore } from "./media-generator-cli.ts";

const adminUrl = testDatabaseUrl();
const KEY = "test-only-app-encryption-key-0123456789";
const TOKEN = "hf_oauth_access_token_test_only";
const HIGGSFIELD: ConnectedGenerator = {
  kind: "mcp",
  endpoint: "https://mcp.higgsfield.example/mcp",
  tool: "generate_image",
  model: "soul",
  secret_ref: "MEDIA_GENERATOR_TOKEN",
  monthly_count_cap: 10,
  monthly_paise_cap: 100_000,
  cost_per_generation_paise: 5_000,
};

describe.skipIf(adminUrl === undefined)("media generator CLI", () => {
  let database: TestDatabase;
  let store: GeneratorStore;
  const read = (name: string) => storedSecretReader(database.db, { APP_ENCRYPTION_KEY: KEY })(name);

  beforeAll(async () => {
    database = await createTestDatabase(adminUrl ?? "");
    store = { db: database.db, box: secretBox(KEY) };
  });

  afterAll(async () => {
    await database.close();
  });

  it("refuses a connected generator until its credential is sealed", async () => {
    expect(await applyMediaGenerator(store, { config: HIGGSFIELD, token: null })).toMatch(
      /No credential is sealed under MEDIA_GENERATOR_TOKEN/,
    );
    expect(await applyMediaGenerator(store, { config: HIGGSFIELD, token: "\n" })).toMatch(/empty/);
    expect((await mediaGeneratorConfig(database.db)).kind).toBe("none");
  });

  it("seals the sign-in token in the secrets store and keeps only its name in the generator row", async () => {
    expect(await applyMediaGenerator(store, { config: HIGGSFIELD, token: `${TOKEN}\n` })).toBeNull();
    expect(await read("MEDIA_GENERATOR_TOKEN")).toBe(TOKEN);
    expect(await mediaGeneratorConfig(database.db)).toEqual(HIGGSFIELD);
    const rows = await database.db.execute(sql`
      select (select count(*)::int from ${schema.secrets} where ${schema.secrets.sealed} like ${`%${TOKEN}%`}) as clear_secrets,
        (select count(*)::int from core.media_generator g where row_to_json(g)::text like ${`%${TOKEN}%`}) as clear_config
    `);
    expect(rows[0]).toEqual({ clear_secrets: 0, clear_config: 0 });
    expect(await storedSecretReader(database.db, {})("MEDIA_GENERATOR_TOKEN")).toBeNull();
  });

  it("rotates the token in place and keeps the generator", async () => {
    expect(await sealGeneratorToken(store, "hf_rotated_token")).toBeNull();
    expect(await read("MEDIA_GENERATOR_TOKEN")).toBe("hf_rotated_token");
    expect(await applyMediaGenerator(store, { config: HIGGSFIELD, token: null })).toBeNull();
    const audit = await database.db
      .select({ verb: schema.auditLog.verb })
      .from(schema.auditLog)
      .where(sql`${schema.auditLog.target} = 'secret:MEDIA_GENERATOR_TOKEN'`);
    expect(audit.map((row) => row.verb)).toEqual(["secret.created", "secret.rotated"]);
  });

  it("turns off without a credential and refuses a token with no generator set", async () => {
    expect(await applyMediaGenerator(store, { config: { kind: "none" }, token: null })).toBeNull();
    expect(await sealGeneratorToken(store, "hf_x")).toMatch(/No generator is set/);
  });
});

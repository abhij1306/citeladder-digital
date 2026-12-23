import { runwaySettingsSchema, RUNWAY_SECRET } from "@citeladder/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mediaGeneratorConfig } from "./ad-drafts.ts";
import { saveRunway, turnOffRunway } from "./runway-settings.ts";
import { auditLog } from "./schema.ts";
import { publicSealingKey, secretBox, secretSealer } from "./sealing.ts";
import { deleteSecret, loadSecret } from "./secrets.ts";
import { createTestDatabase, testDatabaseUrl, type TestDatabase } from "./test-database.ts";

const adminUrl = testDatabaseUrl();
const actor = "admin@example.com";
const KEY = "key_test_key_test_key";
const form = {
  key: KEY,
  model: "gen4.5",
  seconds: "5",
  rupees_per_video: "60",
  videos_per_month: "20",
  rupees_per_month: "1200",
};

describe("Runway settings form", () => {
  it("refuses a length the model does not make and a monthly limit under one video", () => {
    const fields = (change: Partial<typeof form>) =>
      runwaySettingsSchema.safeParse({ ...form, ...change }).error?.issues.map((issue) => issue.path[0]);
    expect(fields({})).toBeUndefined();
    expect(fields({ model: "veo3.1_fast" })).toEqual(["seconds"]);
    expect(fields({ rupees_per_month: "50" })).toEqual(["rupees_per_month"]);
    expect(fields({ rupees_per_video: "" })).toEqual(["rupees_per_video"]);
  });
});

describe.skipIf(adminUrl === undefined)("Runway settings", () => {
  let database: TestDatabase;
  const encryptionKey = "test-only-app-encryption-key-0123456789";
  const box = secretBox(encryptionKey);
  const sealer = secretSealer(publicSealingKey(encryptionKey));
  const save = (change: Partial<typeof form> = {}) =>
    saveRunway(database.db, { box: sealer, actor, settings: runwaySettingsSchema.parse({ ...form, ...change }) });

  beforeAll(async () => {
    database = await createTestDatabase(adminUrl ?? "");
  });
  afterAll(() => database.close());

  it("needs a key first, keeps it on a later change and removes it when turned off", async () => {
    expect(await save({ key: "" })).toBe("no_key");
    expect(await turnOffRunway(database.db, actor)).toBe(false);
    expect(await save()).toBe("saved");
    await deleteSecret(database.db, { name: RUNWAY_SECRET, actor });
    expect(await save({ key: "" })).toBe("no_key");
    expect(await save()).toBe("saved");
    const [off] = await Promise.all([turnOffRunway(database.db, actor), save({ key: "" })]);
    expect(off).toBe(true);
    expect(await mediaGeneratorConfig(database.db)).toEqual({ kind: "none" });
    expect(await save()).toBe("saved");
    expect(await save({ key: "", seconds: "8" })).toBe("saved");
    expect(await mediaGeneratorConfig(database.db)).toEqual({
      kind: "runway",
      endpoint: "https://api.dev.runwayml.com",
      model: "gen4.5",
      seconds: 8,
      secret_ref: RUNWAY_SECRET,
      monthly_count_cap: 20,
      monthly_paise_cap: 120_000,
      cost_per_generation_paise: 6_000,
    });
    expect(await loadSecret(database.db, { box, name: RUNWAY_SECRET })).toBe(KEY);
    expect(JSON.stringify(await database.db.select().from(auditLog))).not.toContain(KEY);
    expect(await turnOffRunway(database.db, actor)).toBe(true);
    expect(await mediaGeneratorConfig(database.db)).toEqual({ kind: "none" });
    expect(await loadSecret(database.db, { box, name: RUNWAY_SECRET })).toBeNull();
  });
});

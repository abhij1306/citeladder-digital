import { createClient } from "@citeladder/db";
import { createTestDatabase, testDatabaseUrl, type TestDatabase } from "@citeladder/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appendRawVersions, countRaw } from "./raw.ts";

const adminUrl = testDatabaseUrl();

describe.skipIf(adminUrl === undefined)("versions of a raw record", () => {
  let database: TestDatabase;
  const name = { source: "shopify", stream: "orders" };

  beforeAll(async () => {
    database = await createTestDatabase(adminUrl ?? "");
  });

  afterAll(async () => {
    await database.close();
  });

  it("adds a row only when the record changed, even twice in one millisecond", async () => {
    const slug = `${database.prefix}_raw`;
    await createClient(database.db, { client: { slug, name: "Raw" }, actor: "test" });
    const target = { slug, name, extractedAt: new Date("2026-12-04T05:30:00.000Z") };
    const write = (total: string) => appendRawVersions(database.db, target, [{ key: "1", data: { id: 1, total } }]);
    expect(await write("10.00")).toBe(1);
    expect(await write("10.00")).toBe(0);
    expect(await write("12.00")).toBe(1);
    expect(await countRaw(database.db, slug, name)).toBe(2);
  });
});

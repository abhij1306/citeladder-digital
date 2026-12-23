import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, testDatabaseUrl, type TestDatabase } from "./test-database.ts";
import { tuneWarehouse } from "./warehouse-tuning.ts";

const adminUrl = testDatabaseUrl();

async function randomPageCost(url: string): Promise<string | undefined> {
  const session = postgres(url, { max: 1, onnotice: () => undefined });
  try {
    const [row] = await session<{ random_page_cost: string }[]>`show random_page_cost`;
    return row?.random_page_cost;
  } finally {
    await session.end({ timeout: 5 });
  }
}

describe.skipIf(adminUrl === undefined)("warehouse planner settings", () => {
  let warehouse: TestDatabase;
  let neighbour: TestDatabase;

  beforeAll(async () => {
    [warehouse, neighbour] = await Promise.all([
      createTestDatabase(adminUrl ?? ""),
      createTestDatabase(adminUrl ?? ""),
    ]);
  });

  afterAll(async () => {
    await Promise.all([warehouse.close(), neighbour.close()]);
  });

  it("apply to new warehouse sessions only, and again on the next upgrade", async () => {
    const before = await randomPageCost(neighbour.url);
    await tuneWarehouse(warehouse.db);
    await tuneWarehouse(warehouse.db);
    expect(await randomPageCost(warehouse.url)).toBe("1.1");
    expect(await randomPageCost(neighbour.url)).toBe(before);
  });
});

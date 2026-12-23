import { schema } from "@citeladder/db";
import { createTestDatabase, testDatabaseUrl, type TestDatabase } from "@citeladder/db/testing";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { audit } from "./audit";

const adminUrl = testDatabaseUrl();
const entry = {
  actor: "marketer@example.test",
  verb: "product_costs.upload",
  target: "client:demo",
  payload: { updated: 3 },
};

describe.skipIf(adminUrl === undefined)("audit rows for changes the Console has already saved", () => {
  let database: TestDatabase;

  beforeAll(async () => {
    database = await createTestDatabase(adminUrl ?? "");
  });

  afterAll(async () => {
    await database.close();
  });

  it("records who changed what", async () => {
    await audit(database.db, entry);
    const rows = await database.db
      .select({
        actor: schema.auditLog.actor,
        verb: schema.auditLog.verb,
        target: schema.auditLog.target,
        payload: schema.auditLog.payload,
      })
      .from(schema.auditLog);
    expect(rows).toEqual([entry]);
  });

  it("does not fail the finished change when the row cannot be written", async () => {
    await database.db.execute(sql`alter table ${schema.auditLog} rename to audit_log_away`);
    await expect(audit(database.db, entry)).resolves.toBeUndefined();
  });
});

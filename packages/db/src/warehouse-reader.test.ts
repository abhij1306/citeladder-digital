import { sql } from "drizzle-orm";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createClient } from "./clients.ts";
import { secretBox } from "./sealing.ts";
import { putSecret } from "./secrets.ts";
import { createTestDatabase, pgErrorCode, testDatabaseUrl, type TestDatabase } from "./test-database.ts";
import { ensureWarehouseReader, WAREHOUSE_READER_ROLE } from "./warehouse-reader.ts";

const adminUrl = testDatabaseUrl();
const PASSWORD = "test-only-warehouse-reader-password";
const PERMISSION_DENIED = "42501";
const READ_ONLY_TRANSACTION = "25006";

describe.skipIf(adminUrl === undefined)("warehouse reader role", () => {
  let database: TestDatabase;
  let reader: postgres.Sql | undefined;
  const slug = (name: string) => `${database.prefix}_${name}`;

  async function attempt(query: string, mode: "read" | "write" = "read"): Promise<number | string> {
    try {
      if (reader === undefined) throw new Error("reader is not connected");
      const rows = await (mode === "write"
        ? reader.begin("read write", (tx) => tx.unsafe(query))
        : reader.unsafe(query));
      return rows.length;
    } catch (error) {
      return pgErrorCode(error);
    }
  }

  beforeAll(async () => {
    database = await createTestDatabase(adminUrl ?? "");
    await createClient(database.db, { client: { slug: slug("a"), name: "Client A" }, actor: "test" });
    await database.db.execute(sql.raw(`create table "raw_${slug("a")}".customers (email text)`));
    await database.db.execute(
      sql.raw(
        `insert into "c_${slug("a")}".orders (order_id, created_at, total_paise, financial_status) values ('a-1', now(), 100, 'paid')`,
      ),
    );
    await putSecret(database.db, {
      box: secretBox("test-only-encryption-key-0123456789"),
      name: "META_ACCESS_TOKEN_X",
      value: "token",
      actor: "test",
      overwrite: "any",
    });
    await database.db.execute(
      sql.raw(
        `do $$ begin create role ${WAREHOUSE_READER_ROLE} login; exception when duplicate_object then null; end $$`,
      ),
    );
    await database.db.execute(sql.raw(`grant usage on schema core, "raw_${slug("a")}" to ${WAREHOUSE_READER_ROLE}`));
    await database.db.execute(
      sql.raw(`grant select on core.secrets, "raw_${slug("a")}".customers to ${WAREHOUSE_READER_ROLE}`),
    );
    expect(await ensureWarehouseReader(database.db, PASSWORD)).toBe(1);
    await createClient(database.db, { client: { slug: slug("b"), name: "Client B" }, actor: "test" });
    const url = new URL(database.url);
    url.username = WAREHOUSE_READER_ROLE;
    url.password = PASSWORD;
    reader = postgres(url.toString(), { max: 1, onnotice: () => undefined });
  });

  afterAll(async () => {
    await reader?.end({ timeout: 5 });
    await database.close();
  });

  it("logs in and reads the reporting tables and views of every client", async () => {
    expect(await attempt(`select * from "c_${slug("a")}".orders`)).toBe(1);
    expect(await attempt(`select * from "c_${slug("a")}".v_home_kpis('2026-01-01', '2026-02-01')`)).toBe(1);
    expect(await attempt(`select * from "c_${slug("b")}".orders`)).toBe(0);
  });

  it("cannot read secrets, users, the audit log or raw data, even after older grants", async () => {
    expect(await attempt("select * from core.secrets")).toBe(PERMISSION_DENIED);
    expect(await attempt("select * from core.users")).toBe(PERMISSION_DENIED);
    expect(await attempt("select * from core.audit_log")).toBe(PERMISSION_DENIED);
    expect(await attempt(`select * from "raw_${slug("a")}".customers`)).toBe(PERMISSION_DENIED);
  });

  it("cannot write, even in a read-write transaction", async () => {
    const insert = `insert into "c_${slug("a")}".orders (order_id, created_at, total_paise, financial_status) values ('a-2', now(), 1, 'paid')`;
    expect(await attempt(insert)).toBe(READ_ONLY_TRANSACTION);
    expect(await attempt(insert, "write")).toBe(PERMISSION_DENIED);
    expect(await attempt(`delete from "c_${slug("a")}".orders`, "write")).toBe(PERMISSION_DENIED);
    expect(await attempt(`create table "c_${slug("a")}".notes (id int)`, "write")).toBe(PERMISSION_DENIED);
    expect(await attempt("create table public.notes (id int)", "write")).toBe(PERMISSION_DENIED);
    expect(await attempt("update core.secrets set sealed = 'x'", "write")).toBe(PERMISSION_DENIED);
  });

  it("refuses a short password", async () => {
    await expect(ensureWarehouseReader(database.db, "short")).rejects.toThrow();
  });
});

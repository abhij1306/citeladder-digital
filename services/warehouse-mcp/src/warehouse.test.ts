import { createHash, randomUUID } from "node:crypto";
import { createLogger, LIMITS } from "@citeladder/core";
import { createClient } from "@citeladder/db";
import { createTestDatabase, testDatabaseUrl, type TestDatabase } from "@citeladder/db/testing";
import type { RunContext } from "@citeladder/mcp-host";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createWarehouseServer } from "./server.ts";
import { createWarehouse, type Warehouse } from "./warehouse.ts";

const adminUrl = testDatabaseUrl();
const PERMISSION_DENIED = "42501";
const QUERY_CANCELED = "57014";

type Result = {
  readonly isError?: boolean | undefined;
  readonly structuredContent?: Record<string, unknown> | undefined;
};

describe.skipIf(adminUrl === undefined)("warehouse-mcp", () => {
  let database: TestDatabase;
  let warehouse: Warehouse;
  let a: string;
  let b: string;
  const lines: string[] = [];

  function runFor(clientId: string): RunContext {
    return { clientId, runId: randomUUID(), expiresAt: Math.floor(Date.now() / 1000) + 600 };
  }

  async function call(run: RunContext, name: string, args: Record<string, unknown> = {}): Promise<Result> {
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await createWarehouseServer(warehouse, run).connect(serverSide);
    const client = new Client({ name: "test", version: "0.0.0" });
    await client.connect(clientSide);
    const result = await client.callTool({ name, arguments: args });
    await client.close();
    return {
      isError: result.isError,
      structuredContent: result.structuredContent as Record<string, unknown> | undefined,
    };
  }

  beforeAll(async () => {
    database = await createTestDatabase(adminUrl ?? "");
    a = `${database.prefix}_a`;
    b = `${database.prefix}_b`;
    await createClient(database.db, { client: { slug: a, name: "Client A" }, actor: "test" });
    await createClient(database.db, { client: { slug: b, name: "Client B" }, actor: "test" });
    const seed = postgres(database.url, { max: 1, onnotice: () => undefined });
    const hash = createHash("sha256").update("customer").digest("hex");
    await seed.unsafe(
      `insert into "c_${a}".orders (order_id, created_at, total_paise, financial_status, customer_key)
       select 'a' || n, now(), n * 100, 'paid', '${hash}' from generate_series(1, 12) n`,
    );
    await seed.unsafe(
      `insert into "c_${b}".orders (order_id, created_at, total_paise, financial_status) values ('b1', now(), 999, 'paid')`,
    );
    await seed.end({ timeout: 5 });
    warehouse = createWarehouse({
      url: database.url,
      logger: createLogger("warehouse-mcp", (line) => lines.push(line)),
      timeoutMs: 300,
      rowCap: 10,
    });
  });

  afterAll(async () => {
    await warehouse.close();
    await database.close();
  });

  it("answers a read on the client's own schema through search_path and logs it with the row count", async () => {
    const run = runFor(a);
    const result = await call(run, "sql.query", {
      sql: "select count(*)::int as n, sum(total_paise)::int as paise from orders;",
    });
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toMatchObject({ rows: [{ n: 12, paise: 7_800 }], row_count: 1, truncated: false });
    const logged = lines
      .map((line) => JSON.parse(line) as Record<string, unknown>)
      .find((line) => line["run"] === run.runId);
    expect(logged).toMatchObject({ message: "sql.query", status: "ok", client: a, rows: 1 });
  });

  it("fails a cross-client read with permission denied", async () => {
    for (const sql of [
      `select * from "c_${b}".orders`,
      `select * from "c_${b}".v_home_kpis('2026-11-01', '2026-12-01')`,
    ]) {
      const result = await call(runFor(a), "sql.query", { sql });
      expect(result.isError).toBe(true);
      expect(result.structuredContent?.["code"]).toBe(PERMISSION_DENIED);
    }
    const core = await call(runFor(a), "sql.query", { sql: "select * from core.actions" });
    expect(core.structuredContent?.["code"]).toBe(PERMISSION_DENIED);
  });

  it("cannot switch role or run a second statement to escape the client's role", async () => {
    const escape = await call(runFor(a), "sql.query", {
      sql: `select set_config('role', current_setting('session_authorization'), true)`,
    });
    expect(escape.isError).toBe(true);
    expect(escape.structuredContent?.["code"]).toBe(PERMISSION_DENIED);
    const stacked = await call(runFor(a), "sql.query", {
      sql: `select 1) q; reset role; select * from "c_${b}".orders; select * from (select 1`,
    });
    expect(stacked.isError).toBe(true);
    const write = await call(runFor(a), "sql.query", {
      sql: `with gone as (delete from orders returning 1) select * from gone`,
    });
    expect(write.isError).toBe(true);
  });

  it("refuses every query when agent roles could call set_config", async () => {
    const admin = postgres(database.url, { max: 1, onnotice: () => undefined });
    const signature = "pg_catalog.set_config(text, text, boolean)";
    await admin.unsafe(`grant execute on function ${signature} to public`);
    const result = await call(runFor(a), "sql.query", { sql: "select 1 as one" });
    await admin.unsafe(`revoke execute on function ${signature} from public`);
    await admin.end({ timeout: 5 });
    expect(result.structuredContent).toMatchObject({ code: "not_hardened" });
  });

  it("stops a query at the timeout and says how to fix it", async () => {
    const result = await call(runFor(a), "sql.query", { sql: "select pg_sleep(2)" });
    expect(result.isError).toBe(true);
    expect(result.structuredContent?.["code"]).toBe(QUERY_CANCELED);
    expect(String(result.structuredContent?.["error"])).toContain("Aggregate in SQL");
  });

  it("caps rows and masks hashed keys", async () => {
    const result = await call(runFor(a), "sql.query", {
      sql: "select order_id, customer_key from orders order by order_id",
    });
    expect(result.structuredContent).toMatchObject({ row_count: 10, truncated: true, masked_hashes: 10 });
    const rows = result.structuredContent?.["rows"] as { customer_key: string }[];
    expect(new Set(rows.map((row) => row.customer_key))).toEqual(new Set(["[hashed]"]));
  });

  it("returns only the rows that fit the size cap, and says so", async () => {
    const wide = (rows: number, chars: number) =>
      call(runFor(a), "sql.query", {
        sql: `select n, repeat('x', ${chars}) as wide from generate_series(1, ${rows}) n order by n`,
      });
    const full = await wide(3, 20_000);
    expect(full.structuredContent).toMatchObject({ row_count: 3, truncated: false });
    const cut = await wide(8, 20_000);
    expect(cut.structuredContent).toMatchObject({ row_count: 4, truncated: true });
    expect(JSON.stringify(cut.structuredContent?.["rows"]).length).toBeLessThanOrEqual(LIMITS.sqlResultChars);
    const oversized = await wide(1, 100_000);
    expect(oversized.isError).toBe(true);
    expect(oversized.structuredContent).toMatchObject({ code: "result_too_large" });
  });

  it("masks hashes inside arrays, JSON, changed case and error messages", async () => {
    const result = await call(runFor(a), "sql.query", {
      sql: "select array_agg(customer_key) as keys, upper(min(customer_key)) as upper_key, json_agg(o) as orders from (select * from orders limit 2) o",
    });
    expect(JSON.stringify(result.structuredContent)).not.toMatch(/[0-9a-f]{64}/i);
    expect(result.structuredContent?.["masked_hashes"]).toBe(3);
    const failed = await call(runFor(a), "sql.query", { sql: "select customer_key::int from orders limit 1" });
    expect(failed.isError).toBe(true);
    expect(JSON.stringify(failed.structuredContent)).not.toMatch(/[0-9a-f]{64}/i);
  });

  it("asks for aliases when columns repeat", async () => {
    const result = await call(runFor(a), "sql.query", { sql: "select 1 as n, 2 as n" });
    expect(result.structuredContent).toMatchObject({ code: "duplicate_columns" });
  });

  it("lists only the client's own tables, views and functions with descriptions", async () => {
    const result = await call(runFor(a), "sql.schema");
    const listing = result.structuredContent as {
      schema: string;
      relations: { name: string; kind: string; description: string | null }[];
      functions: { name: string; arguments: string; description: string | null }[];
    };
    expect(listing.schema).toBe(`c_${a}`);
    expect(listing.relations.find((relation) => relation.name === "orders")).toMatchObject({ kind: "table" });
    expect(listing.relations.find((relation) => relation.name === "v_segment_summary")).toMatchObject({ kind: "view" });
    expect(listing.functions.find((fn) => fn.name === "v_home_kpis")?.arguments).toContain("p_from date");
    expect(listing.relations.every((relation) => relation.description !== null)).toBe(true);
    expect(listing.functions.find((fn) => fn.name === "channel_lines")?.description).toContain("counted orders");
  });
});

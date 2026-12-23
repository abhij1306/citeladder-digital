import { CHECKS_FOR } from "@citeladder/core";
import { asc, eq, sql } from "drizzle-orm";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ClientExistsError,
  UnknownClientError,
  UnsafeAgentRoleError,
  archiveClient,
  clientObjects,
  createClient,
} from "./clients.ts";
import { activeClientById } from "./directory.ts";
import { auditLog, checks, clients, users } from "./schema.ts";
import { seed } from "./seed.ts";
import { createTestDatabase, pgErrorCode, testDatabaseUrl, type TestDatabase } from "./test-database.ts";

const adminUrl = testDatabaseUrl();
const PERMISSION_DENIED = "42501";

describe.skipIf(adminUrl === undefined)("database core", () => {
  let database: TestDatabase;
  let probe: postgres.Sql;
  const slug = (name: string) => `${database.prefix}_${name}`;

  async function readAs(role: string, query: string): Promise<{ rows: number } | { denied: string }> {
    try {
      return await probe.begin(async (tx) => {
        await tx.unsafe(`set local role "${role}"`);
        const rows = await tx.unsafe(query);
        return { rows: rows.length };
      });
    } catch (error) {
      return { denied: pgErrorCode(error) };
    }
  }

  beforeAll(async () => {
    database = await createTestDatabase(adminUrl ?? "");
    probe = postgres(database.url, { max: 1, onnotice: () => undefined });
    await createClient(database.db, { client: { slug: slug("a"), name: "Client A" }, actor: "test" });
    await createClient(database.db, { client: { slug: slug("b"), name: "Client B" }, actor: "test" });
    await database.db.execute(sql.raw(`create table "raw_${slug("a")}".orders (id bigint)`));
    await database.db.execute(
      sql.raw(
        `insert into "c_${slug("b")}".orders (order_id, created_at, total_paise, financial_status) values ('b-1', now(), 0, 'paid')`,
      ),
    );
  });

  afterAll(async () => {
    await probe.end({ timeout: 5 });
    await database.close();
  });

  it("creates the client row with INR and the IST default", async () => {
    const rows = await database.db
      .select()
      .from(clients)
      .where(eq(clients.id, slug("a")));
    expect(rows).toMatchObject([{ name: "Client A", currency: "INR", timezone: "Asia/Kolkata", active: true }]);
  });

  it("creates both schemas and the agent role", async () => {
    const objects = clientObjects(slug("a"));
    const found = await probe`
      select
        (select count(*)::int from pg_namespace where nspname in (${objects.rawSchema}, ${objects.cleanSchema})) as schemas,
        (select count(*)::int from pg_roles where rolname = ${objects.agentRole} and not rolcanlogin) as roles
    `;
    expect(found[0]).toEqual({ schemas: 2, roles: 1 });
  });

  it("seeds every check with its default schedule and budget", async () => {
    const rows = await database.db
      .select({
        checkKey: checks.checkKey,
        enabled: checks.enabled,
        budget: checks.tokenBudget,
        cron: checks.scheduleCron,
      })
      .from(checks)
      .where(eq(checks.clientId, slug("a")))
      .orderBy(asc(checks.checkKey));
    expect(rows.map((row) => row.checkKey)).toEqual([...CHECKS_FOR.ecommerce].sort());
    expect(rows.every((row) => row.enabled)).toBe(true);
    expect(rows.find((row) => row.checkKey === "budget_anomalies")).toMatchObject({
      budget: 30_000,
      cron: "0 * * * *",
    });
  });

  it("gives a lead generation client only the checks that work without orders, products or stock", async () => {
    await createClient(database.db, {
      client: { slug: slug("g"), name: "Client G", businessModel: "lead_gen" },
      actor: "test",
    });
    const rows = await database.db
      .select({ checkKey: checks.checkKey })
      .from(checks)
      .where(eq(checks.clientId, slug("g")))
      .orderBy(asc(checks.checkKey));
    expect(rows.map((row) => row.checkKey)).toEqual([
      "budget_anomalies",
      "competitor_ads",
      "creative_fatigue",
      "lead_truth",
      "paid_vs_ai_answers",
    ]);
    expect(await activeClientById(database.db, slug("g"))).toMatchObject({ businessModel: "lead_gen" });
    expect(await activeClientById(database.db, slug("a"))).toMatchObject({ businessModel: "ecommerce" });
  });

  it("reuses an agent role left by an earlier database on the same server", async () => {
    await probe.unsafe(`create role "agent_ro_${slug("r")}" nologin`);
    await createClient(database.db, { client: { slug: slug("r"), name: "Client R" }, actor: "test" });
    expect(
      await readAs(`agent_ro_${slug("r")}`, `select 1 from pg_namespace where nspname = 'c_${slug("r")}'`),
    ).toEqual({ rows: 1 });
  });

  it("refuses to reuse an agent role that can log in", async () => {
    await probe.unsafe(`create role "agent_ro_${slug("l")}" login`);
    await expect(
      createClient(database.db, { client: { slug: slug("l"), name: "Client L" }, actor: "test" }),
    ).rejects.toBeInstanceOf(UnsafeAgentRoleError);
    expect(
      await database.db
        .select()
        .from(clients)
        .where(eq(clients.id, slug("l"))),
    ).toEqual([]);
  });

  it("lets the agent role read its own clean schema, including tables made later", async () => {
    expect(await readAs(`agent_ro_${slug("a")}`, `select * from "c_${slug("a")}".orders`)).toEqual({ rows: 0 });
    expect(await readAs(`agent_ro_${slug("b")}`, `select * from "c_${slug("b")}".orders`)).toEqual({ rows: 1 });
  });

  it("denies the agent role another client's clean schema", async () => {
    expect(await readAs(`agent_ro_${slug("a")}`, `select * from "c_${slug("b")}".orders`)).toEqual({
      denied: PERMISSION_DENIED,
    });
  });

  it("denies the agent role its own raw schema and the core schema", async () => {
    const role = `agent_ro_${slug("a")}`;
    expect(await readAs(role, `select * from "raw_${slug("a")}".orders`)).toEqual({ denied: PERMISSION_DENIED });
    expect(await readAs(role, "select * from core.clients")).toEqual({ denied: PERMISSION_DENIED });
  });

  it("denies the agent role any write in its own clean schema", async () => {
    expect(
      await readAs(
        `agent_ro_${slug("a")}`,
        `insert into "c_${slug("a")}".segments (segment_id, name) values ('x', 'x')`,
      ),
    ).toEqual({
      denied: PERMISSION_DENIED,
    });
  });

  it("refuses a duplicate client", async () => {
    await expect(
      createClient(database.db, { client: { slug: slug("a"), name: "Again" }, actor: "test" }),
    ).rejects.toBeInstanceOf(ClientExistsError);
  });

  it("refuses an invalid slug before touching the database", async () => {
    await expect(
      createClient(database.db, { client: { slug: "Bad-Slug", name: "Bad" }, actor: "test" }),
    ).rejects.toThrow(/client slug/);
  });

  it("archives a client: inactive, checks off, data and role kept, audited", async () => {
    await createClient(database.db, { client: { slug: slug("z"), name: "Client Z" }, actor: "test" });
    await archiveClient(database.db, { slug: slug("z"), actor: "admin@cube27.local" });

    const [client] = await database.db
      .select()
      .from(clients)
      .where(eq(clients.id, slug("z")));
    const enabled = await database.db
      .select()
      .from(checks)
      .where(eq(checks.clientId, slug("z")));
    const audit = await database.db
      .select({ actor: auditLog.actor, verb: auditLog.verb })
      .from(auditLog)
      .where(eq(auditLog.target, `client:${slug("z")}`))
      .orderBy(asc(auditLog.id));

    expect(client?.active).toBe(false);
    expect(enabled.filter((row) => row.enabled)).toEqual([]);
    expect(audit).toEqual([
      { actor: "test", verb: "client.create" },
      { actor: "admin@cube27.local", verb: "client.archive" },
    ]);
    expect(
      await readAs(`agent_ro_${slug("z")}`, `select 1 from pg_namespace where nspname = 'c_${slug("z")}'`),
    ).toEqual({ rows: 1 });
  });

  it("refuses to archive an unknown client", async () => {
    await expect(archiveClient(database.db, { slug: slug("none"), actor: "test" })).rejects.toBeInstanceOf(
      UnknownClientError,
    );
  });

  it("refuses rows the code never writes", async () => {
    const codes = await Promise.all(
      [
        sql`insert into core.clients (id, name) values ('Bad Slug', 'x')`,
        sql`insert into core.checks (client_id, check_key, schedule_cron, token_budget) values (${slug("a")}, 'seo', '* * * * *', 1)`,
        sql`insert into core.agent_runs (client_id, check_key, status) values (${slug("a")}, 'revenue_truth', 'ok')`,
        sql`insert into core.agent_runs (client_id, check_key) values (${slug("b")}, 'unknown_check')`,
      ].map((statement) => database.db.execute(statement).then(() => "ok", pgErrorCode)),
    );
    expect(codes).toEqual(["23514", "23514", "23514", "23503"]);
  });

  it("seeds the admin user and demo clients once", async () => {
    const settings = {
      admin: { email: `${database.prefix}@cube27.local`, name: "Admin" },
      demoClients: [
        { slug: slug("demo"), name: "Demo", businessModel: "ecommerce" as const },
        { slug: slug("demo_l"), name: "Demo leads", businessModel: "lead_gen" as const },
      ],
    };
    const first = await seed(database.db, settings);
    const second = await seed(database.db, settings);
    const admins = await database.db.select().from(users).where(eq(users.email, settings.admin.email));

    expect(first).toEqual({ adminCreated: true, demoClientsCreated: 2 });
    expect(second).toEqual({ adminCreated: false, demoClientsCreated: 0 });
    expect(admins).toMatchObject([{ role: "admin", active: true }]);
  });
});

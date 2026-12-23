import { desc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { archiveClient, createClient } from "./clients.ts";
import {
  activeClientById,
  activeClientsWithOpenActions,
  activeUserByEmail,
  listClients,
  listUsers,
  recentAudit,
} from "./directory.ts";
import { auditLog, users } from "./schema.ts";
import { createTestDatabase, testDatabaseUrl, type TestDatabase } from "./test-database.ts";
import { LastAdminError, UnknownUserError, UserExistsError, createUser, updateUser } from "./users.ts";

const adminUrl = testDatabaseUrl();

describe.skipIf(adminUrl === undefined)("users and the admin directory", () => {
  let database: TestDatabase;

  beforeAll(async () => {
    database = await createTestDatabase(adminUrl ?? "");
    await createUser(database.db, {
      user: { email: "anchor@cube27.local", name: "Anchor", role: "admin" },
      actor: "a",
    });
  });

  afterAll(async () => {
    await database.close();
  });

  it("creates a user with a lower-case email and logs who did it", async () => {
    const id = await createUser(database.db, {
      user: { email: "Meera@Cube27.Local", name: "Meera", role: "marketer" },
      actor: "admin@cube27.local",
    });
    expect(await activeUserByEmail(database.db, "MEERA@cube27.local")).toMatchObject({ id, role: "marketer" });
    const [entry] = await database.db.select().from(auditLog).orderBy(desc(auditLog.id)).limit(1);
    expect(entry).toMatchObject({ actor: "admin@cube27.local", verb: "user.create", target: `user:${id}` });
  });

  it("refuses a second user with the same email", async () => {
    await expect(
      createUser(database.db, { user: { email: "meera@cube27.local", name: "Meera 2", role: "admin" }, actor: "a" }),
    ).rejects.toBeInstanceOf(UserExistsError);
  });

  it("changes a role, deactivates a user and audits each change", async () => {
    const id = await createUser(database.db, {
      user: { email: "ravi@cube27.local", name: "Ravi", role: "marketer" },
      actor: "a",
    });
    await updateUser(database.db, { id, change: { kind: "role", role: "admin" }, actor: "a" });
    expect(await activeUserByEmail(database.db, "ravi@cube27.local")).toMatchObject({ role: "admin" });
    await updateUser(database.db, { id, change: { kind: "active", active: false }, actor: "a" });
    expect(await activeUserByEmail(database.db, "ravi@cube27.local")).toBeUndefined();
    const verbs = await database.db
      .select({ verb: auditLog.verb })
      .from(auditLog)
      .where(eq(auditLog.target, `user:${id}`));
    expect(verbs.map((row) => row.verb).sort()).toEqual(["user.active", "user.create", "user.role"]);
    expect((await listUsers(database.db)).at(-1)).toMatchObject({ id, active: false });
  });

  it("skips a change that changes nothing and never leaves the Console without an active admin", async () => {
    const id = await createUser(database.db, {
      user: { email: "only@cube27.local", name: "Only", role: "admin" },
      actor: "a",
    });
    await updateUser(database.db, { id, change: { kind: "role", role: "admin" }, actor: "a" });
    const entries = await database.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.target, `user:${id}`));
    expect(entries.map((entry) => entry.verb)).toEqual(["user.create"]);
    const others = await database.db.select({ id: users.id }).from(users).where(eq(users.role, "admin"));
    for (const other of others.filter((row) => row.id !== id)) {
      await updateUser(database.db, { id: other.id, change: { kind: "active", active: false }, actor: "a" });
    }
    await expect(
      updateUser(database.db, { id, change: { kind: "role", role: "marketer" }, actor: "a" }),
    ).rejects.toBeInstanceOf(LastAdminError);
    expect(await activeUserByEmail(database.db, "only@cube27.local")).toMatchObject({ role: "admin" });
  });

  it("fails on an unknown user id", async () => {
    await expect(
      updateUser(database.db, {
        id: "00000000-0000-4000-8000-000000000000",
        change: { kind: "active", active: true },
        actor: "a",
      }),
    ).rejects.toBeInstanceOf(UnknownUserError);
  });

  it("lists active clients first, the newest audit entries first and only active clients, with zero open Actions, in the switcher", async () => {
    const live = `${database.prefix}_live`;
    const gone = `${database.prefix}_gone`;
    await createClient(database.db, { client: { slug: gone, name: "Aardvark Rugs" }, actor: "a" });
    await createClient(database.db, { client: { slug: live, name: "Zen Linen" }, actor: "a" });
    await archiveClient(database.db, { slug: gone, actor: "a" });
    await archiveClient(database.db, { slug: gone, actor: "a" });
    const archives = await database.db.select().from(auditLog).where(eq(auditLog.verb, "client.archive"));
    expect(archives).toHaveLength(1);
    expect((await listClients(database.db)).map((client) => [client.id, client.active])).toEqual([
      [live, true],
      [gone, false],
    ]);
    expect((await recentAudit(database.db))[0]).toMatchObject({ verb: "client.archive", target: `client:${gone}` });
    expect(await activeClientsWithOpenActions(database.db)).toEqual([
      { id: live, name: "Zen Linen", timezone: "Asia/Kolkata", businessModel: "ecommerce", open: 0 },
    ]);
    expect(await activeClientById(database.db, gone)).toBeUndefined();
    expect(await activeClientById(database.db, live)).toMatchObject({ name: "Zen Linen", open: 0 });
  });
});

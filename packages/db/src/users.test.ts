import { desc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { archiveClient, createClient } from "./clients.ts";
import { activeClientsWithOpenActions, activeUserByEmail, listClients, listUsers, recentAudit } from "./directory.ts";
import { auditLog } from "./schema.ts";
import { createTestDatabase, testDatabaseUrl, type TestDatabase } from "./test-database.ts";
import { UnknownUserError, UserExistsError, createUser, updateUser } from "./users.ts";

const adminUrl = testDatabaseUrl();

describe.skipIf(adminUrl === undefined)("users and the admin directory", () => {
  let database: TestDatabase;

  beforeAll(async () => {
    database = await createTestDatabase(adminUrl ?? "");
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
    expect((await listClients(database.db)).map((client) => [client.id, client.active])).toEqual([
      [live, true],
      [gone, false],
    ]);
    expect((await recentAudit(database.db))[0]).toMatchObject({ verb: "client.archive", target: `client:${gone}` });
    expect(await activeClientsWithOpenActions(database.db)).toEqual([
      { id: live, name: "Zen Linen", timezone: "Asia/Kolkata", open: 0 },
    ]);
  });
});

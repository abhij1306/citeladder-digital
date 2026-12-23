import { and, desc, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { installAdminEmail } from "./install-admin.ts";
import { auditLog, secrets, users } from "./schema.ts";
import { publicSealingKey, secretBox, secretSealer, SecretUnreadableError } from "./sealing.ts";
import { loadSecrets, putSecret, secretAges } from "./secrets.ts";
import { createTestDatabase, testDatabaseUrl, type TestDatabase } from "./test-database.ts";
import { ensureInstallAdmin, INSTALL_ACTOR } from "./users.ts";

const KEY = "test-only-app-encryption-key-0123456789";
const TOKEN = "EAAB-meta-token-value";
const SEALED_BEFORE = "v1.FGyq733TrcEv98t_.s0dLUrVSFjedS8vaSGkYwQ.8x7BAD61fz51X0R0SmZSG6j86kZN";

describe("secret box", () => {
  const box = secretBox(KEY);

  it("round-trips a value without storing it in plain text", () => {
    const sealed = box.seal("META_ACCESS_TOKEN_DEMO", TOKEN);
    expect(sealed.startsWith("v1.")).toBe(true);
    expect(sealed).not.toContain(TOKEN);
    expect(box.seal("META_ACCESS_TOKEN_DEMO", TOKEN)).not.toBe(sealed);
    expect(box.open("META_ACCESS_TOKEN_DEMO", sealed)).toBe(TOKEN);
  });

  it("refuses a value moved to another name, a tampered value and another key", () => {
    const sealed = box.seal("META_ACCESS_TOKEN_DEMO", TOKEN);
    expect(() => box.open("META_ACCESS_TOKEN_OTHER", sealed)).toThrow(SecretUnreadableError);
    const tampered = sealed.slice(0, -2) + (sealed.endsWith("A") ? "BB" : "AA");
    expect(() => box.open("META_ACCESS_TOKEN_DEMO", tampered)).toThrow(SecretUnreadableError);
    expect(() => secretBox(`${KEY}-rotated`).open("META_ACCESS_TOKEN_DEMO", sealed)).toThrow(SecretUnreadableError);
    expect(() => box.open("META_ACCESS_TOKEN_DEMO", "plain-text")).toThrow(SecretUnreadableError);
  });

  it("needs a key of at least 16 characters", () => {
    expect(() => secretBox("short")).toThrow();
  });
});

describe("sealing with the public key", () => {
  const box = secretBox(KEY);
  const publicKey = publicSealingKey(KEY);
  const sealer = secretSealer(publicKey);
  const name = "META_ACCESS_TOKEN_DEMO";

  it("seals a value that only the encryption key opens, next to values sealed before", () => {
    const sealed = sealer.seal(name, TOKEN);
    expect(sealed.startsWith("v1.")).toBe(true);
    expect(sealed).not.toContain(TOKEN);
    expect(sealer.seal(name, TOKEN)).not.toBe(sealed);
    expect(box.open(name, sealed)).toBe(TOKEN);
    expect(box.open(name, box.seal(name, TOKEN))).toBe(TOKEN);
    expect(box.open(name, SEALED_BEFORE)).toBe(TOKEN);
    expect(() => secretBox(publicKey).open(name, sealed)).toThrow(SecretUnreadableError);
    expect(Object.keys(sealer)).toEqual(["seal"]);
  });

  it("refuses another name, another key and a change to any part", () => {
    const sealed = sealer.seal(name, TOKEN);
    expect(() => box.open("META_ACCESS_TOKEN_OTHER", sealed)).toThrow(SecretUnreadableError);
    expect(() => secretBox(`${KEY}-rotated`).open(name, sealed)).toThrow(SecretUnreadableError);
    const parts = sealed.split(".");
    const other = sealer.seal(name, TOKEN).split(".");
    for (const index of [1, 2, 3, 4]) {
      const mixed = parts.map((part, at) => (at === index ? (other[index] ?? "") : part)).join(".");
      if (mixed !== sealed) expect(() => box.open(name, mixed)).toThrow(SecretUnreadableError);
    }
    expect(() => box.open(name, `${sealed}.extra`)).toThrow(SecretUnreadableError);
  });

  it("gives the same public key every time, so running it again never strands a saved value", () => {
    expect(publicSealingKey(` ${KEY} `)).toBe(publicKey);
    expect(publicSealingKey(`${KEY}-rotated`)).not.toBe(publicKey);
    expect(() => publicSealingKey("short")).toThrow();
    expect(() => secretSealer("not-a-public-key")).toThrow();
  });
});

const adminUrl = testDatabaseUrl();

describe.skipIf(adminUrl === undefined)("stored secrets and the install admin", () => {
  let database: TestDatabase;
  const box = secretBox(KEY);

  beforeAll(async () => {
    database = await createTestDatabase(adminUrl ?? "");
  });

  afterAll(async () => {
    await database.close();
  });

  it("stores tokens sealed, audits each write without the value and loads them back", async () => {
    const write = { box, actor: "cli", name: "LISTMONK_API_TOKEN", overwrite: "any" } as const;
    expect(await putSecret(database.db, { ...write, value: "first" })).toBe("created");
    expect(await putSecret(database.db, { ...write, value: "second" })).toBe("rotated");
    const imported = { ...write, value: "second", overwrite: "imported_only" } as const;
    expect(await putSecret(database.db, imported)).toBe("unchanged");
    const [row] = await database.db.select().from(secrets).where(eq(secrets.name, "LISTMONK_API_TOKEN"));
    expect(row?.sealed).not.toContain("second");
    const audit = await database.db.select().from(auditLog).orderBy(desc(auditLog.id)).limit(2);
    expect(audit.map((entry) => entry.verb)).toEqual(["secret.rotated", "secret.created"]);
    expect(JSON.stringify(audit)).not.toContain("second");
    expect(await loadSecrets(database.db, box)).toEqual({
      values: { LISTMONK_API_TOKEN: "second" },
      unreadable: [],
    });
  });

  it("reports a secret sealed under another key as unreadable instead of failing", async () => {
    await putSecret(database.db, {
      box: secretBox(`${KEY}-old`),
      actor: "cli",
      name: "OLD_TOKEN",
      value: "x",
      overwrite: "any",
    });
    const loaded = await loadSecrets(database.db, box);
    expect(loaded.unreadable).toEqual(["OLD_TOKEN"]);
    expect(loaded.values).not.toHaveProperty("OLD_TOKEN");
  });

  it("refuses names that are not environment variable names and plain-text rows", async () => {
    await expect(
      putSecret(database.db, { box, actor: "cli", name: "bad name", value: "x", overwrite: "any" }),
    ).rejects.toThrow();
    await expect(
      database.db.execute(sql`insert into core.secrets (name, sealed, set_by) values ('PLAIN', 'token', 'cli')`),
    ).rejects.toThrow();
  });

  it("never lets an install import replace a token set by hand", async () => {
    const imported = { box, actor: INSTALL_ACTOR, name: "N8N_API_KEY", overwrite: "imported_only" } as const;
    expect(await putSecret(database.db, { ...imported, value: "from-env" })).toBe("created");
    expect(await putSecret(database.db, { ...imported, value: "from-env-2" })).toBe("rotated");
    const byHand = { box, actor: "cli", name: "N8N_API_KEY", value: "by-hand", overwrite: "any" } as const;
    expect(await putSecret(database.db, byHand)).toBe("rotated");
    expect(await putSecret(database.db, { ...imported, value: "from-env-2" })).toBe("kept");
    expect((await loadSecrets(database.db, box)).values["N8N_API_KEY"]).toBe("by-hand");
  });

  it("flags secrets older than the rotation period", async () => {
    await database.db
      .update(secrets)
      .set({ updatedAt: new Date("2026-08-01T00:00:00Z") })
      .where(eq(secrets.name, "OLD_TOKEN"));
    const ages = await secretAges(database.db, new Date("2026-12-04T00:00:00Z"));
    expect(ages.find((age) => age.name === "OLD_TOKEN")?.rotationDue).toBe(true);
    expect(ages.find((age) => age.name === "LISTMONK_API_TOKEN")?.rotationDue).toBe(false);
  });

  it("creates the install admin once and leaves a later role change alone", async () => {
    const email = installAdminEmail({ CONSOLE_ADMIN_EMAIL: " Owner@Cube27.Local " });
    expect(email).toBe("owner@cube27.local");
    expect(await ensureInstallAdmin(database.db, email ?? "")).toBe("created");
    await database.db.update(users).set({ role: "marketer" }).where(eq(users.email, "owner@cube27.local"));
    expect(await ensureInstallAdmin(database.db, email ?? "")).toBe("exists");
    const [user] = await database.db.select().from(users).where(eq(users.email, "owner@cube27.local"));
    expect(user).toMatchObject({ role: "marketer", name: "owner" });
    const created = await database.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.actor, INSTALL_ACTOR), eq(auditLog.verb, "user.create")));
    expect(created).toHaveLength(1);
    expect(installAdminEmail({})).toBeNull();
    expect(() => installAdminEmail({ CONSOLE_ADMIN_EMAIL: "not-an-email" })).toThrow();
  });
});

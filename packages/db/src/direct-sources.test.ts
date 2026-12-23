import { clientEnvName, directCredentialsSchema, type DirectCredentials } from "@citeladder/core";
import { asc, like } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createClient } from "./clients.ts";
import {
  directSource,
  holdsLease,
  loadCursor,
  recordSourceTest,
  releaseLease,
  removeDirectSource,
  saveCursor,
  saveDirectSource,
  takeLease,
} from "./direct-sources.ts";
import { auditLog, connections, secrets } from "./schema.ts";
import { secretBox } from "./sealing.ts";
import { loadSecret, putSecret } from "./secrets.ts";
import { createTestDatabase, testDatabaseUrl, type TestDatabase } from "./test-database.ts";

const adminUrl = testDatabaseUrl();
const box = secretBox("test-only-app-encryption-key-0123456789");
const TOKEN = "shpat_first_token_value";
const SECRET = "shpss_client_secret_value";

const tokenLogin = (account: string): DirectCredentials =>
  directCredentialsSchema.parse({ source: "shopify", auth: "token", account, token: TOKEN });

describe.skipIf(adminUrl === undefined)("directly connected accounts", () => {
  let database: TestDatabase;
  let clientId: string;
  const ref = () => ({ clientId, source: "shopify" as const });
  const save = (credentials: DirectCredentials) =>
    saveDirectSource(database.db, { box, clientId, credentials, actor: "admin@example.test" });
  const lease = async (holder: string, credentialsSetAt?: Date) => {
    const row = await directSource(database.db, ref());
    if (row === null) throw new Error("not connected");
    return takeLease(database.db, { ...ref(), holder, credentialsSetAt: credentialsSetAt ?? row.credentialsSetAt });
  };
  const stored = async () => {
    const rows = await database.db
      .select()
      .from(secrets)
      .where(like(secrets.name, "SHOPIFY_%"))
      .orderBy(asc(secrets.name));
    return rows.map((row) => row.name.replace(`_${clientId.toUpperCase()}`, ""));
  };

  beforeAll(async () => {
    database = await createTestDatabase(adminUrl ?? "");
    clientId = `${database.prefix}_direct`;
    await createClient(database.db, { client: { slug: clientId, name: "Direct" }, actor: "test" });
  });

  afterAll(async () => {
    await database.close();
  });

  it("seals the credentials, audits the change without them and keeps one account per platform", async () => {
    expect(await save(tokenLogin("https://Acme.myshopify.com/admin"))).toEqual({ kind: "saved" });
    expect(await directSource(database.db, ref())).toMatchObject({
      account: "acme.myshopify.com",
      pullState: "waiting",
    });
    const [sealed] = await database.db.select().from(secrets).where(like(secrets.name, "SHOPIFY_ADMIN_TOKEN_%"));
    expect(sealed?.sealed).not.toContain(TOKEN);
    expect(await loadSecret(database.db, { box, name: sealed?.name ?? "" })).toBe(TOKEN);
    expect(JSON.stringify(await database.db.select().from(auditLog))).not.toContain(TOKEN);
    expect(await save(tokenLogin("other.myshopify.com"))).toEqual({
      kind: "other_account",
      account: "acme.myshopify.com",
    });
    expect(await database.db.select().from(connections)).toHaveLength(1);
  });

  it("drops the old token when the login changes and ignores a test of the old login", async () => {
    const before = await directSource(database.db, ref());
    await save(
      directCredentialsSchema.parse({
        source: "shopify",
        auth: "app",
        account: "acme.myshopify.com",
        clientId: "app-id",
        clientSecret: SECRET,
      }),
    );
    expect(await stored()).toEqual(["SHOPIFY_DIRECT_CLIENT_SECRET"]);
    const test = { steps: [{ name: "Sign-in", state: "ok" as const, detail: "Acme" }] };
    const result = { ...ref(), test, at: new Date() };
    expect(
      await recordSourceTest(database.db, { ...result, credentialsSetAt: before?.credentialsSetAt ?? new Date(0) }),
    ).toBe(false);
    const after = await directSource(database.db, ref());
    expect(
      await recordSourceTest(database.db, { ...result, credentialsSetAt: after?.credentialsSetAt ?? new Date(0) }),
    ).toBe(true);
  });

  it("gives no lease to a load that read older credentials", async () => {
    expect(await lease("stale", new Date(0))).toBeNull();
  });

  it("lets one loader work at a time and keeps the run until it is done", async () => {
    const first = await lease("a");
    expect(first).not.toBeNull();
    expect(await lease("b")).toBeNull();
    expect(await releaseLease(database.db, { ...ref(), holder: "b" }, { kind: "more", note: null, waitMs: 0 })).toBe(
      false,
    );
    await releaseLease(database.db, { ...ref(), holder: "a" }, { kind: "more", note: null, waitMs: 0 });
    expect(await lease("b")).toEqual(first);
    await releaseLease(database.db, { ...ref(), holder: "b" }, { kind: "done", at: new Date() });
    expect(await lease("c")).not.toEqual(first);
  });

  it("stops a loader that started before the credentials were replaced", async () => {
    await releaseLease(database.db, { ...ref(), holder: "c" }, { kind: "more", note: null, waitMs: 0 });
    const run = await lease("old");
    await save(tokenLogin("acme.myshopify.com"));
    expect(await stored()).toEqual(["SHOPIFY_ADMIN_TOKEN", "SHOPIFY_DIRECT_CLIENT_SECRET"]);
    expect(await holdsLease(database.db, { ...ref(), holder: "old" })).toBe(false);
    expect(await releaseLease(database.db, { ...ref(), holder: "old" }, { kind: "more", note: null, waitMs: 0 })).toBe(
      false,
    );
    expect(await lease("new")).toEqual(run);
  });

  it("removes the credentials on disconnect and keeps the connection record", async () => {
    expect(await removeDirectSource(database.db, { ...ref(), actor: "admin@example.test" })).toBe(true);
    expect(await stored()).toEqual([]);
    expect(await directSource(database.db, ref())).toBeNull();
    expect(await database.db.select().from(connections)).toMatchObject([{ state: "off" }]);
    expect(await removeDirectSource(database.db, { ...ref(), actor: "admin@example.test" })).toBe(false);
  });

  it("keeps the webhook signing secret and another client's account when one is replaced or disconnected", async () => {
    const other = `${database.prefix}_other`;
    await createClient(database.db, { client: { slug: other, name: "Other" }, actor: "test" });
    const actor = "admin@example.test";
    const theirs = { clientId: other, source: "shopify" as const };
    const signing = clientEnvName({ prefix: "SHOPIFY_CLIENT_SECRET", clientSlug: clientId });
    await putSecret(database.db, { box, name: signing, value: "webhook-secret", actor, overwrite: "any" });
    await saveDirectSource(database.db, {
      box,
      clientId: other,
      credentials: tokenLogin("other.myshopify.com"),
      actor,
    });
    await save(tokenLogin("acme.myshopify.com"));
    const row = await directSource(database.db, theirs);
    const held = { ...theirs, holder: "theirs" };
    const run = await takeLease(database.db, { ...held, credentialsSetAt: row?.credentialsSetAt ?? new Date(0) });
    const cursor = { stream: "orders", state: { at: 1 }, added: 1, runId: run?.runId ?? "", done: false };
    await saveCursor(database.db, { ...theirs, ...cursor });

    const tokenName = clientEnvName({ prefix: "SHOPIFY_ADMIN_TOKEN", clientSlug: other });
    const before = await loadSecret(database.db, { box, name: tokenName });
    await save(tokenLogin("acme.myshopify.com"));
    expect(await removeDirectSource(database.db, { ...ref(), actor })).toBe(true);
    expect(await directSource(database.db, ref())).toBeNull();
    expect(await loadCursor(database.db, { ...ref(), stream: "orders" })).toBeNull();
    expect(await loadSecret(database.db, { box, name: signing })).toBe("webhook-secret");
    expect(await loadSecret(database.db, { box, name: tokenName })).toBe(before);
    expect(await holdsLease(database.db, held)).toBe(true);
    expect(await loadCursor(database.db, { ...theirs, stream: "orders" })).toMatchObject({ state: { at: 1 } });
  });

  it("saves and disconnects the same account at once without a deadlock", async () => {
    await save(tokenLogin("acme.myshopify.com"));
    const actor = "admin@example.test";
    const together = Array.from({ length: 6 }, (_, index) =>
      index % 2 === 0 ? save(tokenLogin("acme.myshopify.com")) : removeDirectSource(database.db, { ...ref(), actor }),
    );
    await expect(Promise.all(together)).resolves.toHaveLength(6);
  });
});

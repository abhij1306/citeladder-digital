import {
  clientEnvName,
  directSettingsSchema,
  sourceTestSchema,
  LIMITS,
  normalizeAccount,
  SECRET_PREFIXES,
  SOURCE_KIND,
  SOURCE_SECRET_PREFIXES,
  type DirectAuth,
  type DirectCredentials,
  type DirectSettings,
  type DirectSource,
  type SourceTest,
} from "@citeladder/core";
import { and, asc, eq, isNull, lt, or, sql } from "drizzle-orm";
import { boundedError } from "./connection-checks.ts";
import type { Database } from "./connection.ts";
import { auditLog, clients, connections, directSources, sourceCursors } from "./schema.ts";
import type { SecretSealer } from "./sealing.ts";
import { deleteSecret, putSecret } from "./secrets.ts";

export const DIRECT_METHOD = "direct";

type Executor = Pick<Database, "select" | "insert" | "update" | "delete" | "execute">;
export type SourceRef = { readonly clientId: string; readonly source: DirectSource };

export type DirectSourceRow = SourceRef & {
  readonly connectionId: string;
  readonly account: string;
  readonly auth: DirectAuth;
  readonly settings: DirectSettings;
  readonly credentialsSetAt: Date;
  readonly test: SourceTest | null;
  readonly testedAt: Date | null;
  readonly pullState: (typeof directSources.$inferSelect)["pullState"];
  readonly pullNote: string | null;
  readonly pulledAt: Date | null;
  readonly progressAt: Date | null;
};

function isSource(ref: SourceRef) {
  return and(eq(directSources.clientId, ref.clientId), eq(directSources.source, ref.source));
}

export async function directSourcesOf(db: Database, clientId: string): Promise<DirectSourceRow[]> {
  const rows = await db
    .select({
      clientId: directSources.clientId,
      source: directSources.source,
      connectionId: directSources.connectionId,
      account: connections.externalRef,
      auth: directSources.auth,
      settings: directSources.settings,
      credentialsSetAt: directSources.credentialsSetAt,
      test: directSources.test,
      testedAt: directSources.testedAt,
      pullState: directSources.pullState,
      pullNote: directSources.pullNote,
      pulledAt: directSources.pulledAt,
      progressAt: directSources.progressAt,
    })
    .from(directSources)
    .innerJoin(connections, eq(connections.id, directSources.connectionId))
    .where(eq(directSources.clientId, clientId))
    .orderBy(asc(directSources.source));
  return rows.map((row) => ({
    ...row,
    settings: directSettingsSchema.parse(row.settings),
    test: sourceTestSchema.nullable().parse(row.test),
  }));
}

export async function directSource(db: Database, ref: SourceRef): Promise<DirectSourceRow | null> {
  return (await directSourcesOf(db, ref.clientId)).find((row) => row.source === ref.source) ?? null;
}

type SecretPart = { readonly prefix: string; readonly value: string };

function secretParts(credentials: DirectCredentials): readonly SecretPart[] {
  switch (credentials.source) {
    case "shopify":
      return credentials.auth === "app"
        ? [{ prefix: SECRET_PREFIXES.shopifyClientSecret, value: credentials.clientSecret }]
        : [{ prefix: SECRET_PREFIXES.shopifyToken, value: credentials.token }];
    case "facebook_marketing":
      return [{ prefix: SECRET_PREFIXES.metaToken, value: credentials.token }];
    case "google_ads":
      return credentials.auth === "service_account"
        ? [{ prefix: SECRET_PREFIXES.googleKey, value: credentials.key }]
        : [
            { prefix: SECRET_PREFIXES.googleClientSecret, value: credentials.clientSecret },
            { prefix: SECRET_PREFIXES.googleRefreshToken, value: credentials.refreshToken },
          ];
    default: {
      const unreachable: never = credentials;
      return unreachable;
    }
  }
}

function settingsOf(credentials: DirectCredentials): DirectSettings {
  return {
    clientId: "clientId" in credentials ? credentials.clientId : null,
    managerId: "managerId" in credentials ? credentials.managerId : null,
    pageId: "pageId" in credentials ? credentials.pageId : null,
  };
}

async function connectionFor(
  tx: Executor,
  input: { readonly clientId: string; readonly source: DirectSource; readonly account: string },
): Promise<string> {
  const kind = SOURCE_KIND[input.source];
  const rows = await tx
    .select({ id: connections.id, externalRef: connections.externalRef })
    .from(connections)
    .where(and(eq(connections.clientId, input.clientId), eq(connections.kind, kind)));
  const known = rows.find((row) => normalizeAccount(input.source, row.externalRef) === input.account);
  if (known !== undefined) {
    await tx.update(connections).set({ method: DIRECT_METHOD }).where(eq(connections.id, known.id));
    return known.id;
  }
  const [created] = await tx
    .insert(connections)
    .values({
      clientId: input.clientId,
      kind,
      externalRef: input.account,
      method: DIRECT_METHOD,
      scopes: ["read"],
      state: "off",
    })
    .returning({ id: connections.id });
  if (created === undefined) throw new Error("connection was not created");
  return created.id;
}

export type SaveOutcome = { readonly kind: "saved" } | { readonly kind: "other_account"; readonly account: string };

export function saveDirectSource(
  db: Database,
  input: {
    readonly box: SecretSealer;
    readonly clientId: string;
    readonly credentials: DirectCredentials;
    readonly actor: string;
  },
): Promise<SaveOutcome> {
  const { clientId, credentials, actor } = input;
  const { source, account, auth } = credentials;
  return db.transaction(async (tx): Promise<SaveOutcome> => {
    await tx.select({ id: clients.id }).from(clients).where(eq(clients.id, clientId)).for("update");
    const [current] = await tx
      .select({ account: connections.externalRef })
      .from(directSources)
      .innerJoin(connections, eq(connections.id, directSources.connectionId))
      .where(isSource({ clientId, source }));
    if (current !== undefined && normalizeAccount(source, current.account) !== account) {
      return { kind: "other_account", account: current.account };
    }
    const parts = secretParts(credentials);
    for (const { prefix, value } of parts) {
      const name = clientEnvName({ prefix, clientSlug: clientId });
      await putSecret(tx, { box: input.box, name, value, actor, overwrite: "any" });
    }
    const kept = new Set<string>([...parts.map((part) => part.prefix), SECRET_PREFIXES.shopifyClientSecret]);
    for (const prefix of SOURCE_SECRET_PREFIXES[source].filter((entry) => !kept.has(entry))) {
      await deleteSecret(tx, { name: clientEnvName({ prefix, clientSlug: clientId }), actor });
    }
    const connectionId = await connectionFor(tx, { clientId, source, account });
    const fresh = {
      connectionId,
      auth,
      settings: settingsOf(credentials),
      credentialsSetAt: sql`date_trunc('milliseconds', clock_timestamp())`,
      test: null,
      testedAt: null,
      pullState: "waiting" as const,
      pullNote: null,
      leaseHolder: null,
      leaseUntil: null,
    };
    await tx
      .insert(directSources)
      .values({ clientId, source, ...fresh })
      .onConflictDoUpdate({ target: [directSources.clientId, directSources.source], set: fresh });
    await tx.insert(auditLog).values({
      actor,
      verb: "connection.credentials_set",
      target: `connection:${clientId}:${SOURCE_KIND[source]}`,
      payload: { externalRef: account, auth },
    });
    return { kind: "saved" };
  });
}

export function removeDirectSource(db: Database, input: SourceRef & { readonly actor: string }): Promise<boolean> {
  return db.transaction(async (tx) => {
    await tx.select({ id: clients.id }).from(clients).where(eq(clients.id, input.clientId)).for("update");
    const [removed] = await tx.delete(directSources).where(isSource(input)).returning();
    if (removed === undefined) return false;
    for (const prefix of SOURCE_SECRET_PREFIXES[input.source]) {
      await deleteSecret(tx, { name: clientEnvName({ prefix, clientSlug: input.clientId }), actor: input.actor });
    }
    await tx.update(connections).set({ state: "off", lastError: null }).where(eq(connections.id, removed.connectionId));
    await tx.insert(auditLog).values({
      actor: input.actor,
      verb: "connection.disconnected",
      target: `connection:${input.clientId}:${SOURCE_KIND[input.source]}`,
    });
    return true;
  });
}

export async function recordSourceTest(
  db: Database,
  input: SourceRef & { readonly test: SourceTest; readonly at: Date; readonly credentialsSetAt: Date },
): Promise<boolean> {
  const updated = await db
    .update(directSources)
    .set({ test: input.test, testedAt: input.at })
    .where(and(isSource(input), eq(directSources.credentialsSetAt, input.credentialsSetAt)))
    .returning({ source: directSources.source });
  return updated.length > 0;
}

export type LeaseRef = SourceRef & { readonly holder: string };

export async function takeLease(
  db: Database,
  lease: LeaseRef & { readonly credentialsSetAt: Date },
): Promise<{ readonly runId: string } | null> {
  const [taken] = await db
    .update(directSources)
    .set({
      leaseHolder: lease.holder,
      leaseUntil: sql`now() + make_interval(secs => ${LIMITS.directPullLeaseSeconds})`,
      runId: sql`coalesce(${directSources.runId}, gen_random_uuid())`,
      progressAt: sql`now()`,
      pullState: "running",
      pullNote: null,
    })
    .where(
      and(
        isSource(lease),
        eq(directSources.credentialsSetAt, lease.credentialsSetAt),
        or(
          isNull(directSources.leaseHolder),
          eq(directSources.leaseHolder, lease.holder),
          lt(directSources.leaseUntil, sql`now()`),
        ),
      ),
    )
    .returning({ runId: directSources.runId });
  return taken === undefined || taken.runId === null ? null : { runId: taken.runId };
}

export type PullEnd =
  | { readonly kind: "done"; readonly at: Date }
  | { readonly kind: "more"; readonly note: string | null; readonly waitMs: number }
  | { readonly kind: "failed"; readonly note: string };

function endSet(end: PullEnd) {
  switch (end.kind) {
    case "done":
      return { pullState: "done" as const, pullNote: null, pulledAt: end.at, runId: null, progressAt: sql`now()` };
    case "more":
      return {
        pullState: "running" as const,
        pullNote: end.note,
        progressAt: sql`now() + make_interval(secs => ${end.waitMs / 1_000})`,
      };
    case "failed":
      return { pullState: "failed" as const, pullNote: boundedError(end.note), progressAt: sql`now()` };
    default: {
      const unreachable: never = end;
      return unreachable;
    }
  }
}

export async function releaseLease(db: Database, lease: LeaseRef, end: PullEnd): Promise<boolean> {
  const released = await db
    .update(directSources)
    .set({ ...endSet(end), leaseHolder: null, leaseUntil: null })
    .where(and(isSource(lease), eq(directSources.leaseHolder, lease.holder)))
    .returning({ source: directSources.source });
  return released.length > 0;
}

export type SourceCursor = { readonly state: unknown; readonly runId: string; readonly done: boolean };

export async function loadCursor(
  db: Executor,
  ref: SourceRef & { readonly stream: string },
): Promise<SourceCursor | null> {
  const [row] = await db
    .select({ state: sourceCursors.state, runId: sourceCursors.runId, done: sourceCursors.done })
    .from(sourceCursors)
    .where(
      and(
        eq(sourceCursors.clientId, ref.clientId),
        eq(sourceCursors.source, ref.source),
        eq(sourceCursors.stream, ref.stream),
      ),
    );
  return row ?? null;
}

export async function holdsLease(tx: Executor, lease: LeaseRef): Promise<boolean> {
  const [row] = await tx
    .select({ source: directSources.source })
    .from(directSources)
    .where(and(isSource(lease), eq(directSources.leaseHolder, lease.holder)))
    .for("update");
  return row !== undefined;
}

export async function saveCursor(
  tx: Executor,
  cursor: SourceRef & {
    readonly stream: string;
    readonly state: object;
    readonly added: number;
    readonly runId: string;
    readonly done: boolean;
  },
): Promise<void> {
  const { clientId, source, stream, state, added, runId, done } = cursor;
  const position = { state, runId, done, savedAt: sql`now()` };
  await tx
    .insert(sourceCursors)
    .values({ clientId, source, stream, records: added, ...position })
    .onConflictDoUpdate({
      target: [sourceCursors.clientId, sourceCursors.source, sourceCursors.stream],
      set: { ...position, records: sql`${sourceCursors.records} + ${added}` },
    });
}

export async function sourceRecords(db: Database, clientId: string): Promise<ReadonlyMap<DirectSource, number>> {
  const rows = await db
    .select({ source: sourceCursors.source, records: sql<string>`sum(${sourceCursors.records})` })
    .from(sourceCursors)
    .where(eq(sourceCursors.clientId, clientId))
    .groupBy(sourceCursors.source);
  return new Map(rows.map((row) => [row.source, Number(row.records)]));
}

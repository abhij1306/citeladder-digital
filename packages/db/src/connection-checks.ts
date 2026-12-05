import { LIMITS, type ConnectionKind, type ConnectionState } from "@citeladder/core";
import { and, asc, eq } from "drizzle-orm";
import type { Database } from "./connection.ts";
import { clients, connections } from "./schema.ts";

export type ConnectionToCheck = {
  readonly id: string;
  readonly kind: ConnectionKind;
  readonly externalRef: string;
  readonly timeZone: string;
};

export function connectionsToCheck(db: Database, clientId: string): Promise<ConnectionToCheck[]> {
  return db
    .select({
      id: connections.id,
      kind: connections.kind,
      externalRef: connections.externalRef,
      timeZone: clients.timezone,
    })
    .from(connections)
    .innerJoin(clients, eq(clients.id, connections.clientId))
    .where(eq(connections.clientId, clientId))
    .orderBy(asc(connections.kind), asc(connections.externalRef))
    .limit(LIMITS.connectionRows);
}

export async function connectionRefs(
  db: Database,
  input: { readonly clientId: string; readonly kind: ConnectionKind },
): Promise<string[]> {
  const rows = await db
    .select({ externalRef: connections.externalRef })
    .from(connections)
    .where(and(eq(connections.clientId, input.clientId), eq(connections.kind, input.kind)))
    .orderBy(asc(connections.externalRef))
    .limit(LIMITS.connectionRows);
  return rows.map((row) => row.externalRef);
}

export type ConnectionCheck = {
  readonly clientId: string;
  readonly id: string;
  readonly state: ConnectionState;
  readonly syncedAt: Date | null;
  readonly error: string | null;
};

export function boundedError(text: string | null): string | null {
  if (text === null || Buffer.byteLength(text) <= LIMITS.externalTextBytes) return text;
  const kept: string[] = [];
  let size = 0;
  for (const char of text) {
    size += Buffer.byteLength(char);
    if (size > LIMITS.externalTextBytes) break;
    kept.push(char);
  }
  return kept.join("");
}

export async function recordConnectionCheck(db: Database, check: ConnectionCheck): Promise<void> {
  const synced = check.syncedAt === null ? {} : { lastSyncAt: check.syncedAt };
  await db
    .update(connections)
    .set({ state: check.state, lastError: boundedError(check.error), ...synced })
    .where(and(eq(connections.clientId, check.clientId), eq(connections.id, check.id)));
}

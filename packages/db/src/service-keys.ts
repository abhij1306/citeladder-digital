import { SERVICE_KEY_SECRET } from "@citeladder/core";
import { inArray } from "drizzle-orm";
import type { Database } from "./connection.ts";
import { secrets } from "./schema.ts";
import { SecretUnreadableError, type SecretBox } from "./sealing.ts";
import { loadSecret } from "./secrets.ts";

type Values = Readonly<Record<string, string | undefined>>;
const NAMES = Object.values(SERVICE_KEY_SECRET);

export async function serviceKeyDates(db: Database): Promise<ReadonlyMap<string, Date>> {
  const rows = await db
    .select({ name: secrets.name, updatedAt: secrets.updatedAt })
    .from(secrets)
    .where(inArray(secrets.name, NAMES));
  return new Map(rows.map((row) => [row.name, row.updatedAt]));
}

export function withServiceKeys(env: Values, stored: Values): Values {
  const saved = NAMES.flatMap((name) => (stored[name] === undefined ? [] : [[name, stored[name]]]));
  return { ...env, ...Object.fromEntries(saved) };
}

export type ServiceKeyValues = { readonly values: Values; readonly unreadable: readonly string[] };

export async function loadServiceKeys(db: Database, box: SecretBox): Promise<ServiceKeyValues> {
  const rows = await Promise.all(
    NAMES.map(async (name) => {
      try {
        return { name, value: await loadSecret(db, { box, name }), readable: true };
      } catch (error) {
        if (!(error instanceof SecretUnreadableError)) throw error;
        return { name, value: null, readable: false };
      }
    }),
  );
  return {
    values: Object.fromEntries(rows.flatMap(({ name, value }) => (value === null ? [] : [[name, value]]))),
    unreadable: rows.filter((row) => !row.readable).map((row) => row.name),
  };
}

import { SERVICE_KEY_SECRET } from "@citeladder/core";
import { inArray } from "drizzle-orm";
import type { Database } from "./connection.ts";
import { secrets } from "./schema.ts";
import { loadSecret, type SecretBox } from "./secrets.ts";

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

export async function loadServiceKeys(db: Database, box: SecretBox): Promise<Values> {
  const entries = await Promise.all(NAMES.map(async (name) => ({ name, value: await loadSecret(db, { box, name }) })));
  return Object.fromEntries(entries.flatMap(({ name, value }) => (value === null ? [] : [[name, value]])));
}

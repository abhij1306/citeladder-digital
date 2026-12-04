import { clientSlugSchema } from "@citeladder/core";
import { activeClientById, schema, type SwitcherClient } from "@citeladder/db";
import { database } from "./db";

export async function routeClient(slug: string): Promise<SwitcherClient | undefined> {
  const parsed = clientSlugSchema.safeParse(slug);
  return parsed.success ? activeClientById(database(), parsed.data) : undefined;
}

export async function audit(entry: {
  readonly actor: string;
  readonly verb: string;
  readonly target: string;
  readonly payload: Readonly<Record<string, unknown>>;
}): Promise<void> {
  await database()
    .insert(schema.auditLog)
    .values({ ...entry, payload: { ...entry.payload } });
}

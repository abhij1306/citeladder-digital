import { clientSlugSchema, createLogger } from "@citeladder/core";
import { activeClientById, schema, type SwitcherClient } from "@citeladder/db";
import { database } from "./db";

const logger = createLogger("console:settings-audit");

export function routeClient(slug: string): Promise<SwitcherClient | undefined> {
  const parsed = clientSlugSchema.safeParse(slug);
  return parsed.success ? activeClientById(database(), parsed.data) : Promise.resolve(undefined);
}

export async function audit(entry: {
  readonly actor: string;
  readonly verb: string;
  readonly target: string;
  readonly payload: Readonly<Record<string, unknown>>;
}): Promise<void> {
  try {
    await database()
      .insert(schema.auditLog)
      .values({ ...entry, payload: { ...entry.payload } });
  } catch (error) {
    logger.error("audit row not written after a completed change", {
      verb: entry.verb,
      target: entry.target,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

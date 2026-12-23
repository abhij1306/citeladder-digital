import { createLogger } from "@citeladder/core";
import { schema, type Database } from "@citeladder/db";

const logger = createLogger("console:audit");

export type AuditEntry = {
  readonly actor: string;
  readonly verb: string;
  readonly target: string;
  readonly payload: Readonly<Record<string, unknown>>;
};

export async function audit(db: Database, entry: AuditEntry): Promise<void> {
  try {
    await db.insert(schema.auditLog).values({ ...entry, payload: { ...entry.payload } });
  } catch (error) {
    logger.error("audit row not written after a completed change", {
      verb: entry.verb,
      target: entry.target,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

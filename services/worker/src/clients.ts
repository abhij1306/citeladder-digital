import { DEFAULT_TIMEZONE } from "@citeladder/core";
import { schema, type Database } from "@citeladder/db";
import { eq } from "drizzle-orm";

export async function activeClient(db: Database, clientId: string): Promise<boolean> {
  const [row] = await db
    .select({ active: schema.clients.active })
    .from(schema.clients)
    .where(eq(schema.clients.id, clientId));
  return row?.active === true;
}

export async function clientTimeZone(db: Database, clientId: string): Promise<string> {
  const [row] = await db
    .select({ timezone: schema.clients.timezone })
    .from(schema.clients)
    .where(eq(schema.clients.id, clientId));
  return row?.timezone ?? DEFAULT_TIMEZONE;
}

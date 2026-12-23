import { sql } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "./connection.ts";

export const WAREHOUSE_RANDOM_PAGE_COST = 1.1;

const databaseSchema = z.tuple([z.object({ name: z.string() })]);

export async function tuneWarehouse(db: Pick<Database, "execute">): Promise<void> {
  const [{ name }] = databaseSchema.parse([...(await db.execute(sql`select current_database() as name`))]);
  await db.execute(
    sql`alter database ${sql.identifier(name)} set random_page_cost = ${sql.raw(String(WAREHOUSE_RANDOM_PAGE_COST))}`,
  );
}

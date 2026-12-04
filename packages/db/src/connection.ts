import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { z } from "zod";
import { migrateClientSchemasInOrder } from "./clean.ts";
import * as schema from "./schema.ts";

export type Database = PostgresJsDatabase<typeof schema> & { readonly $client: postgres.Sql };

export type Connection = {
  readonly db: Database;
  readonly close: () => Promise<void>;
};

const envSchema = z.object({ DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }) });

export function migrationsFolder(): string {
  return join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");
}

export function databaseUrlFromEnv(env: NodeJS.ProcessEnv = process.env): string {
  return envSchema.parse(env).DATABASE_URL;
}

export function connect(url: string): Connection {
  const client = postgres(url, { max: 5, onnotice: () => undefined });
  return {
    db: drizzle(client, { schema }),
    close: () => client.end({ timeout: 5 }),
  };
}

export async function runMigrations(db: Database): Promise<void> {
  await migrate(db, { migrationsFolder: migrationsFolder() });
  await migrateClientSchemasInOrder(db);
}

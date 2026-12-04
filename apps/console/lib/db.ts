import { connect, databaseUrlFromEnv, type Connection, type Database } from "@citeladder/db";

const holder = globalThis as typeof globalThis & { citeladderConnection?: Connection };

export function database(): Database {
  holder.citeladderConnection ??= connect(databaseUrlFromEnv());
  return holder.citeladderConnection.db;
}

import { connect, databaseUrlFromEnv, type Connection, type Database } from "@citeladder/db";

let connection: Connection | undefined;

export function database(): Database {
  connection ??= connect(databaseUrlFromEnv());
  return connection.db;
}

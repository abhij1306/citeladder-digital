import { createLogger } from "@citeladder/core";
import { connect, databaseUrlFromEnv, runMigrations } from "../connection.ts";

const log = createLogger("db:migrate");
const { db, close } = connect(databaseUrlFromEnv());

try {
  await runMigrations(db);
  log.info("migrations applied");
} catch (error) {
  log.error("migrations failed", { error: error instanceof Error ? error.message : String(error) });
  process.exitCode = 1;
} finally {
  await close();
}

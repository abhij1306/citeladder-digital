import { createLogger } from "@citeladder/core";
import { connect, databaseUrlFromEnv, runMigrations } from "../connection.ts";
import { installAdminEmail } from "../install-admin.ts";
import { ensureInstallAdmin } from "../users.ts";

const log = createLogger("db:migrate");
const { db, close } = connect(databaseUrlFromEnv());

try {
  await runMigrations(db);
  log.info("migrations applied");
  const admin = installAdminEmail(process.env);
  if (admin !== null) log.info("install admin", { outcome: await ensureInstallAdmin(db, admin) });
} catch (error) {
  log.error("migrations failed", { error: error instanceof Error ? error.message : String(error) });
  process.exitCode = 1;
} finally {
  await close();
}

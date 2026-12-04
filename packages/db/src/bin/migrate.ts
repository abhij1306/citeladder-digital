import { createLogger } from "@citeladder/core";
import { connect, databaseUrlFromEnv, runMigrations } from "../connection.ts";
import { installAdminEmail } from "../install-admin.ts";
import { ensureInstallAdmin } from "../users.ts";

const log = createLogger("db:migrate");
const { db, close } = connect(databaseUrlFromEnv());

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function installAdmin(): Promise<void> {
  try {
    const admin = installAdminEmail(process.env);
    if (admin !== null) log.info("install admin", { outcome: await ensureInstallAdmin(db, admin) });
  } catch (error) {
    log.error("install admin not created; check ADMIN_EMAIL", { error: message(error) });
    process.exitCode = 1;
  }
}

try {
  await runMigrations(db);
  log.info("migrations applied");
  await installAdmin();
} catch (error) {
  log.error("migrations failed", { error: message(error) });
  process.exitCode = 1;
} finally {
  await close();
}

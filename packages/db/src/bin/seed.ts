import { createLogger } from "@citeladder/core";
import { connect, databaseUrlFromEnv } from "../connection.ts";
import { seed, seedEnvSchema } from "../seed.ts";

const log = createLogger("db:seed");
const { db, close } = connect(databaseUrlFromEnv());

try {
  const result = await seed(db, seedEnvSchema.parse(process.env));
  log.info("seed applied", result);
} catch (error) {
  log.error("seed failed", { error: error instanceof Error ? error.message : String(error) });
  process.exitCode = 1;
} finally {
  await close();
}

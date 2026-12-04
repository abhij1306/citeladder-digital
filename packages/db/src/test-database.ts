import { randomBytes } from "node:crypto";
import postgres from "postgres";
import { z } from "zod";
import { connect, runMigrations, type Connection } from "./connection.ts";

export type TestDatabase = Connection & {
  readonly url: string;
  readonly prefix: string;
};

const pgErrorSchema = z.union([
  z.object({ code: z.string() }),
  z.object({ cause: z.object({ code: z.string() }) }).transform((error) => error.cause),
]);

export function pgErrorCode(error: unknown): string {
  const parsed = pgErrorSchema.safeParse(error);
  return parsed.success ? parsed.data.code : "unknown";
}

export function testDatabaseUrl(env: NodeJS.ProcessEnv = process.env): string | undefined {
  return [env["TEST_DATABASE_URL"], env["DATABASE_URL"]].find((url) => url !== undefined && url !== "");
}

export async function createTestDatabase(adminUrl: string): Promise<TestDatabase> {
  const prefix = `t${randomBytes(4).toString("hex")}`;
  const name = `cl_test_${prefix}`;
  const admin = postgres(adminUrl, { max: 1, onnotice: () => undefined });
  await admin.unsafe(`create database "${name}"`);
  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  const connection = connect(url.toString());
  const dropDatabase = async () => {
    await connection.close();
    await admin.unsafe(`drop database if exists "${name}" with (force)`);
  };
  try {
    await runMigrations(connection.db);
  } catch (error) {
    await dropDatabase();
    await admin.end({ timeout: 5 });
    throw error;
  }

  return {
    ...connection,
    url: url.toString(),
    prefix,
    close: async () => {
      await dropDatabase();
      const roles = await admin<{ rolname: string }[]>`
        select rolname from pg_roles where starts_with(rolname, ${`agent_ro_${prefix}_`})
      `;
      await Promise.all(roles.map((role) => admin.unsafe(`drop role "${role.rolname}"`)));
      await admin.end({ timeout: 5 });
    },
  };
}

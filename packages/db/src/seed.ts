import { DEMO_CLIENT_SLUG, LIMITS, SYSTEM_ACTOR } from "@citeladder/core";
import { z } from "zod";
import { ClientExistsError, createClient } from "./clients.ts";
import type { Database } from "./connection.ts";
import { users } from "./schema.ts";

export type SeedSettings = {
  readonly admin: { readonly email: string; readonly name: string };
  readonly demoClient: { readonly slug: string; readonly name: string };
};

const DEMO_CLIENT_NAME = "Demo Home Textiles";

export const seedEnvSchema = z
  .object({
    SEED_ADMIN_EMAIL: z
      .email()
      .max(LIMITS.emailBytes)
      .transform((email) => email.toLowerCase())
      .default("admin@cube27.local"),
    SEED_ADMIN_NAME: z.string().trim().min(1).max(LIMITS.clientNameChars).default("Cube27 Admin"),
  })
  .transform((env): SeedSettings => ({
    admin: { email: env.SEED_ADMIN_EMAIL, name: env.SEED_ADMIN_NAME },
    demoClient: { slug: DEMO_CLIENT_SLUG, name: DEMO_CLIENT_NAME },
  }));

export type SeedResult = { readonly adminCreated: boolean; readonly demoClientCreated: boolean };

async function seedAdmin(db: Database, settings: SeedSettings): Promise<boolean> {
  const inserted = await db
    .insert(users)
    .values({ email: settings.admin.email, name: settings.admin.name, role: "admin" })
    .onConflictDoNothing({ target: users.email })
    .returning({ id: users.id });
  return inserted.length > 0;
}

async function seedDemoClient(db: Database, client: SeedSettings["demoClient"]): Promise<boolean> {
  try {
    await createClient(db, { client, actor: SYSTEM_ACTOR });
    return true;
  } catch (error) {
    if (error instanceof ClientExistsError) return false;
    throw error;
  }
}

export async function seed(db: Database, settings: SeedSettings): Promise<SeedResult> {
  const [adminCreated, demoClientCreated] = await Promise.all([
    seedAdmin(db, settings),
    seedDemoClient(db, settings.demoClient),
  ]);
  return { adminCreated, demoClientCreated };
}

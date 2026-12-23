import { DEMO_CLIENT_SLUG, DEMO_LEAD_CLIENT_SLUG, LIMITS, SYSTEM_ACTOR, type BusinessModel } from "@citeladder/core";
import { z } from "zod";
import { ClientExistsError, createClient } from "./clients.ts";
import type { Database } from "./connection.ts";
import { users } from "./schema.ts";

export type SeedSettings = {
  readonly admin: { readonly email: string; readonly name: string };
  readonly demoClients: readonly DemoClientSeed[];
};
type DemoClientSeed = { readonly slug: string; readonly name: string; readonly businessModel: BusinessModel };

const DEMO_CLIENTS: readonly DemoClientSeed[] = [
  { slug: DEMO_CLIENT_SLUG, name: "Demo Home Textiles", businessModel: "ecommerce" },
  { slug: DEMO_LEAD_CLIENT_SLUG, name: "Demo Kitchen Studio", businessModel: "lead_gen" },
];

export const seedEnvSchema = z
  .object({
    SEED_ADMIN_EMAIL: z
      .email()
      .max(LIMITS.emailBytes)
      .transform((email) => email.toLowerCase())
      .default("admin@example.com"),
    SEED_ADMIN_NAME: z.string().trim().min(1).max(LIMITS.clientNameChars).default("Demo Admin"),
  })
  .transform((env): SeedSettings => ({
    admin: { email: env.SEED_ADMIN_EMAIL, name: env.SEED_ADMIN_NAME },
    demoClients: DEMO_CLIENTS,
  }));

export type SeedResult = { readonly adminCreated: boolean; readonly demoClientsCreated: number };

async function seedAdmin(db: Database, settings: SeedSettings): Promise<boolean> {
  const inserted = await db
    .insert(users)
    .values({ email: settings.admin.email, name: settings.admin.name, role: "admin" })
    .onConflictDoNothing({ target: users.email })
    .returning({ id: users.id });
  return inserted.length > 0;
}

async function seedDemoClient(db: Database, client: DemoClientSeed): Promise<boolean> {
  try {
    await createClient(db, { client, actor: SYSTEM_ACTOR });
    return true;
  } catch (error) {
    if (error instanceof ClientExistsError) return false;
    throw error;
  }
}

export async function seed(db: Database, settings: SeedSettings): Promise<SeedResult> {
  const [adminCreated, demoClients] = await Promise.all([
    seedAdmin(db, settings),
    Promise.all(settings.demoClients.map((client) => seedDemoClient(db, client))),
  ]);
  return { adminCreated, demoClientsCreated: demoClients.filter(Boolean).length };
}

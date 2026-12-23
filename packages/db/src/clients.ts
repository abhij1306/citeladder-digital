import {
  CHECK_DEFAULTS,
  CHECKS_FOR,
  clientSlugSchema,
  newClientSchema,
  type BusinessModel,
  type ClientSlug,
  type NewClient,
} from "@citeladder/core";
import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import { applyCleanSchema } from "./clean.ts";
import type { Database } from "./connection.ts";
import { auditLog, checks, clients } from "./schema.ts";

export type ClientObjects = {
  readonly rawSchema: string;
  readonly cleanSchema: string;
  readonly agentRole: string;
};

export function clientObjects(slug: ClientSlug): ClientObjects {
  const valid = clientSlugSchema.parse(slug);
  return { rawSchema: `raw_${valid}`, cleanSchema: `c_${valid}`, agentRole: `agent_ro_${valid}` };
}

export class ClientExistsError extends Error {
  readonly slug: string;

  constructor(slug: string) {
    super(`client ${slug} already exists`);
    this.name = "ClientExistsError";
    this.slug = slug;
  }
}

export class UnknownClientError extends Error {
  readonly slug: string;

  constructor(slug: string) {
    super(`client ${slug} does not exist`);
    this.name = "UnknownClientError";
    this.slug = slug;
  }
}

function defaultChecks(clientId: string, businessModel: BusinessModel): (typeof checks.$inferInsert)[] {
  return CHECKS_FOR[businessModel].map((checkKey) => ({
    clientId,
    checkKey,
    scheduleCron: CHECK_DEFAULTS[checkKey].scheduleCron,
    thresholds: { ...CHECK_DEFAULTS[checkKey].thresholds },
    tokenBudget: CHECK_DEFAULTS[checkKey].tokenBudget,
  }));
}

export class UnsafeAgentRoleError extends Error {
  readonly role: string;

  constructor(role: string) {
    super(
      `role ${role} already exists with login, admin attributes or memberships; drop it before creating the client`,
    );
    this.name = "UnsafeAgentRoleError";
    this.role = role;
  }
}

const existingRoleSchema = z.object({ safe: z.boolean() });

async function ensureAgentRole(tx: Pick<Database, "execute">, roleName: string): Promise<void> {
  const existing = await tx.execute(sql`
    select not (r.rolcanlogin or r.rolsuper or r.rolcreaterole or r.rolcreatedb or r.rolreplication or r.rolbypassrls)
      and not exists (select 1 from pg_auth_members m where m.member = r.oid) as safe
    from pg_roles r where r.rolname = ${roleName}
  `);
  const [row] = existing.map((value) => existingRoleSchema.parse(value));
  if (row === undefined) {
    await tx.execute(sql`create role ${sql.identifier(roleName)} nologin`);
    return;
  }
  if (!row.safe) throw new UnsafeAgentRoleError(roleName);
}

export async function createClient(db: Database, input: { client: NewClient; actor: string }): Promise<ClientObjects> {
  const client = newClientSchema.parse(input.client);
  const objects = clientObjects(client.slug);
  const raw = sql.identifier(objects.rawSchema);
  const clean = sql.identifier(objects.cleanSchema);
  const role = sql.identifier(objects.agentRole);

  await db.transaction(async (tx) => {
    const inserted = await tx
      .insert(clients)
      .values({ id: client.slug, name: client.name, timezone: client.timezone, businessModel: client.businessModel })
      .onConflictDoNothing()
      .returning({ id: clients.id });
    if (inserted.length === 0) throw new ClientExistsError(client.slug);

    await tx.execute(sql`create schema ${raw}`);
    await tx.execute(sql`create schema ${clean}`);
    await ensureAgentRole(tx, objects.agentRole);
    await tx.execute(sql`grant ${role} to current_user`);
    await tx.execute(sql`grant usage on schema ${clean} to ${role}`);
    await tx.execute(sql`grant select on all tables in schema ${clean} to ${role}`);
    await tx.execute(sql`alter default privileges in schema ${clean} grant select on tables to ${role}`);
    await applyCleanSchema(tx, client.slug);
    await tx.insert(checks).values(defaultChecks(client.slug, client.businessModel));
    await tx.insert(auditLog).values({
      actor: input.actor,
      verb: "client.create",
      target: `client:${client.slug}`,
      payload: { name: client.name, timezone: client.timezone, businessModel: client.businessModel },
    });
  });
  return objects;
}

export async function archiveClient(db: Database, input: { slug: ClientSlug; actor: string }): Promise<void> {
  const slug = clientSlugSchema.parse(input.slug);
  await db.transaction(async (tx) => {
    const [current] = await tx
      .select({ active: clients.active })
      .from(clients)
      .where(eq(clients.id, slug))
      .for("update");
    if (current === undefined) throw new UnknownClientError(slug);
    if (!current.active) return;
    await tx.update(clients).set({ active: false }).where(eq(clients.id, slug));
    await tx.update(checks).set({ enabled: false }).where(eq(checks.clientId, slug));
    await tx.insert(auditLog).values({ actor: input.actor, verb: "client.archive", target: `client:${slug}` });
  });
}

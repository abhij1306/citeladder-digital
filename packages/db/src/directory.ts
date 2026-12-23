import { LIMITS, OPEN_ACTION_STATUSES, type BusinessModel, type UserRole } from "@citeladder/core";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import type { Database } from "./connection.ts";
import { actions, auditLog, clients, users } from "./schema.ts";

export type ClientRow = {
  readonly id: string;
  readonly name: string;
  readonly timezone: string;
  readonly businessModel: BusinessModel;
  readonly active: boolean;
};

export type UserRow = {
  readonly id: string;
  readonly email: string;
  readonly name: string;
  readonly role: UserRole;
  readonly active: boolean;
};

export type AuditRow = {
  readonly id: number;
  readonly actor: string;
  readonly verb: string;
  readonly target: string;
  readonly at: Date;
};

const userColumns = { id: users.id, email: users.email, name: users.name, role: users.role, active: users.active };

export function listClients(db: Database): Promise<ClientRow[]> {
  return db
    .select({
      id: clients.id,
      name: clients.name,
      timezone: clients.timezone,
      businessModel: clients.businessModel,
      active: clients.active,
    })
    .from(clients)
    .orderBy(desc(clients.active), asc(clients.name))
    .limit(LIMITS.adminListRows);
}

export function listUsers(db: Database): Promise<UserRow[]> {
  return db.select(userColumns).from(users).orderBy(desc(users.active), asc(users.name)).limit(LIMITS.adminListRows);
}

export async function activeUserByEmail(db: Database, email: string): Promise<UserRow | undefined> {
  const [row] = await db
    .select(userColumns)
    .from(users)
    .where(and(eq(users.email, email.toLowerCase()), eq(users.active, true)))
    .limit(1);
  return row;
}

export function recentAudit(db: Database): Promise<AuditRow[]> {
  return db
    .select({ id: auditLog.id, actor: auditLog.actor, verb: auditLog.verb, target: auditLog.target, at: auditLog.at })
    .from(auditLog)
    .orderBy(desc(auditLog.at), desc(auditLog.id))
    .limit(LIMITS.auditLogRows);
}

export type SwitcherClient = {
  readonly id: string;
  readonly name: string;
  readonly timezone: string;
  readonly businessModel: BusinessModel;
  readonly open: number;
};

function switcherQuery(db: Database) {
  const open = db.$count(
    actions,
    and(eq(actions.clientId, clients.id), inArray(actions.status, [...OPEN_ACTION_STATUSES])),
  );
  return db
    .select({
      id: clients.id,
      name: clients.name,
      timezone: clients.timezone,
      businessModel: clients.businessModel,
      open,
    })
    .from(clients);
}

export function activeClientsWithOpenActions(db: Database): Promise<SwitcherClient[]> {
  return switcherQuery(db).where(eq(clients.active, true)).orderBy(asc(clients.name)).limit(LIMITS.adminListRows);
}

export async function activeClientById(db: Database, id: string): Promise<SwitcherClient | undefined> {
  const [row] = await switcherQuery(db)
    .where(and(eq(clients.id, id), eq(clients.active, true)))
    .limit(1);
  return row;
}

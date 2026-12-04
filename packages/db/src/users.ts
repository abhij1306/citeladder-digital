import { newUserSchema, userChangeSchema, type NewUser, type UserChange } from "@citeladder/core";
import { and, eq, ne, type SQL } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "./connection.ts";
import { auditLog, users } from "./schema.ts";

export class UserExistsError extends Error {
  readonly email: string;

  constructor(email: string) {
    super(`user ${email} already exists`);
    this.name = "UserExistsError";
    this.email = email;
  }
}

export class UnknownUserError extends Error {
  readonly id: string;

  constructor(id: string) {
    super(`user ${id} does not exist`);
    this.name = "UnknownUserError";
    this.id = id;
  }
}

export class LastAdminError extends Error {
  constructor() {
    super("the change would leave no active admin");
    this.name = "LastAdminError";
  }
}

export function createUser(db: Database, input: { user: NewUser; actor: string }): Promise<string> {
  const user = newUserSchema.parse(input.user);
  return db.transaction(async (tx) => {
    const [inserted] = await tx
      .insert(users)
      .values(user)
      .onConflictDoNothing({ target: users.email })
      .returning({ id: users.id });
    if (inserted === undefined) throw new UserExistsError(user.email);
    await tx.insert(auditLog).values({
      actor: input.actor,
      verb: "user.create",
      target: `user:${inserted.id}`,
      payload: { role: user.role },
    });
    return inserted.id;
  });
}

function changeValues(change: UserChange): Partial<typeof users.$inferInsert> {
  switch (change.kind) {
    case "role":
      return { role: change.role };
    case "active":
      return { active: change.active };
    default: {
      const unreachable: never = change;
      return unreachable;
    }
  }
}

function changeDiffers(change: UserChange): SQL {
  switch (change.kind) {
    case "role":
      return ne(users.role, change.role);
    case "active":
      return ne(users.active, change.active);
    default: {
      const unreachable: never = change;
      return unreachable;
    }
  }
}

const activeAdmin = and(eq(users.role, "admin"), eq(users.active, true));

export async function updateUser(
  db: Database,
  input: { id: string; change: UserChange; actor: string },
): Promise<void> {
  const id = z.uuid().parse(input.id);
  const change = userChangeSchema.parse(input.change);
  await db.transaction(async (tx) => {
    await tx.select({ id: users.id }).from(users).where(activeAdmin).for("update");
    const [current] = await tx.select({ id: users.id }).from(users).where(eq(users.id, id)).for("update");
    if (current === undefined) throw new UnknownUserError(id);
    const updated = await tx
      .update(users)
      .set(changeValues(change))
      .where(and(eq(users.id, id), changeDiffers(change)))
      .returning({ id: users.id });
    if (updated.length === 0) return;
    if ((await tx.$count(users, activeAdmin)) === 0) throw new LastAdminError();
    await tx.insert(auditLog).values({
      actor: input.actor,
      verb: `user.${change.kind}`,
      target: `user:${id}`,
      payload: change,
    });
  });
}

export const INSTALL_ACTOR = "install";

export async function ensureInstallAdmin(db: Database, email: string): Promise<"created" | "exists"> {
  const user = newUserSchema.parse({ email, name: email.split("@")[0] ?? email, role: "admin" });
  return db.transaction(async (tx) => {
    const [inserted] = await tx
      .insert(users)
      .values(user)
      .onConflictDoNothing({ target: users.email })
      .returning({ id: users.id });
    if (inserted === undefined) return "exists";
    await tx.insert(auditLog).values({
      actor: INSTALL_ACTOR,
      verb: "user.create",
      target: `user:${inserted.id}`,
      payload: { role: user.role },
    });
    return "created";
  });
}

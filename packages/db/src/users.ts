import { newUserSchema, userChangeSchema, type NewUser, type UserChange } from "@citeladder/core";
import { eq } from "drizzle-orm";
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

export async function createUser(db: Database, input: { user: NewUser; actor: string }): Promise<string> {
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

export async function updateUser(
  db: Database,
  input: { id: string; change: UserChange; actor: string },
): Promise<void> {
  const id = z.uuid().parse(input.id);
  const change = userChangeSchema.parse(input.change);
  await db.transaction(async (tx) => {
    const updated = await tx
      .update(users)
      .set(changeValues(change))
      .where(eq(users.id, id))
      .returning({ id: users.id });
    if (updated.length === 0) throw new UnknownUserError(id);
    await tx.insert(auditLog).values({
      actor: input.actor,
      verb: `user.${change.kind}`,
      target: `user:${id}`,
      payload: change,
    });
  });
}

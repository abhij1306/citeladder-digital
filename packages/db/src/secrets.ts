import { LIMITS } from "@citeladder/core";
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { asc, eq, gt, sql } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "./connection.ts";
import { auditLog, SEALED_PREFIX, SECRET_NAME_PATTERN, secrets } from "./schema.ts";
import { INSTALL_ACTOR } from "./users.ts";

const CIPHER = "aes-256-gcm";
const IV_BYTES = 12;
const TAG_BYTES = 16;
const KEY_BYTES = 32;
const DAY_MS = 86_400_000;

export const encryptionKeySchema = z.string().trim().min(16);
export const secretNameSchema = z.string().max(LIMITS.secretNameChars).regex(SECRET_NAME_PATTERN);
const secretValueSchema = z
  .string()
  .min(1)
  .refine((value) => Buffer.byteLength(value) <= LIMITS.secretValueBytes, "secret is too long");

export type SecretBox = {
  readonly seal: (name: string, value: string) => string;
  readonly open: (name: string, sealed: string) => string;
};

export class SecretUnreadableError extends Error {
  readonly secretName: string;

  constructor(name: string) {
    super(`secret ${name} cannot be decrypted with this key`);
    this.name = "SecretUnreadableError";
    this.secretName = name;
  }
}

function sealedParts(sealed: string): readonly [string, string, string] | null {
  if (!sealed.startsWith(SEALED_PREFIX)) return null;
  const [iv, tag, body, ...rest] = sealed.slice(SEALED_PREFIX.length).split(".");
  if (iv === undefined || tag === undefined || body === undefined || rest.length > 0) return null;
  return [iv, tag, body];
}

export function secretBox(encryptionKey: string): SecretBox {
  const key = Buffer.from(
    hkdfSync("sha256", encryptionKeySchema.parse(encryptionKey), "citeladder", "secrets:v1", KEY_BYTES),
  );
  return {
    seal: (name, value) => {
      const iv = randomBytes(IV_BYTES);
      const cipher = createCipheriv(CIPHER, key, iv, { authTagLength: TAG_BYTES });
      cipher.setAAD(Buffer.from(name));
      const body = Buffer.concat([cipher.update(secretValueSchema.parse(value), "utf8"), cipher.final()]);
      return SEALED_PREFIX + [iv, cipher.getAuthTag(), body].map((part) => part.toString("base64url")).join(".");
    },
    open: (name, sealed) => {
      const parts = sealedParts(sealed);
      if (parts === null) throw new SecretUnreadableError(name);
      const [iv, tag, body] = parts;
      try {
        const decipher = createDecipheriv(CIPHER, key, Buffer.from(iv, "base64url"), { authTagLength: TAG_BYTES });
        decipher.setAAD(Buffer.from(name));
        decipher.setAuthTag(Buffer.from(tag, "base64url"));
        return Buffer.concat([decipher.update(Buffer.from(body, "base64url")), decipher.final()]).toString("utf8");
      } catch {
        throw new SecretUnreadableError(name);
      }
    },
  };
}

export type SecretWrite = {
  readonly box: SecretBox;
  readonly name: string;
  readonly value: string;
  readonly actor: string;
  readonly overwrite: "any" | "imported_only";
};

export type SecretOutcome = "created" | "rotated" | "unchanged" | "kept";

function sameValue(box: SecretBox, input: { readonly name: string; readonly sealed: string; readonly value: string }) {
  try {
    return box.open(input.name, input.sealed) === input.value;
  } catch {
    return false;
  }
}

type Transactional = Pick<Database, "transaction">;

export function deleteSecret(
  db: Transactional,
  input: { readonly name: string; readonly actor: string },
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const name = secretNameSchema.parse(input.name);
    const deleted = await tx.delete(secrets).where(eq(secrets.name, name)).returning({ name: secrets.name });
    if (deleted.length === 0) return false;
    await tx.insert(auditLog).values({ actor: input.actor, verb: "secret.deleted", target: `secret:${name}` });
    return true;
  });
}

export function putSecret(db: Transactional, input: SecretWrite): Promise<SecretOutcome> {
  return db.transaction(async (tx) => {
    const name = secretNameSchema.parse(input.name);
    const sealed = input.box.seal(name, input.value);
    const [stored] = await tx
      .select({ sealed: secrets.sealed, setBy: secrets.setBy })
      .from(secrets)
      .where(eq(secrets.name, name))
      .for("update");
    if (stored !== undefined && sameValue(input.box, { name, sealed: stored.sealed, value: input.value })) {
      return "unchanged";
    }
    if (stored !== undefined && input.overwrite === "imported_only" && stored.setBy !== INSTALL_ACTOR) return "kept";
    const [row] = await tx
      .insert(secrets)
      .values({ name, sealed, setBy: input.actor })
      .onConflictDoUpdate({ target: secrets.name, set: { sealed, setBy: input.actor, updatedAt: sql`now()` } })
      .returning({ created: sql<boolean>`(xmax = 0)` });
    const outcome = row?.created === true ? "created" : "rotated";
    await tx.insert(auditLog).values({ actor: input.actor, verb: `secret.${outcome}`, target: `secret:${name}` });
    return outcome;
  });
}

export type StoredSecrets = {
  readonly values: Readonly<Record<string, string>>;
  readonly unreadable: readonly string[];
};

type SecretRow = { readonly name: string; readonly sealed: string; readonly updatedAt: Date };

async function allSecretRows(db: Pick<Database, "select">): Promise<SecretRow[]> {
  const page = async (after: string | null, rows: readonly SecretRow[]): Promise<SecretRow[]> => {
    const batch = await db
      .select({ name: secrets.name, sealed: secrets.sealed, updatedAt: secrets.updatedAt })
      .from(secrets)
      .where(after === null ? undefined : gt(secrets.name, after))
      .orderBy(asc(secrets.name))
      .limit(LIMITS.adminListRows);
    const all = [...rows, ...batch];
    const last = batch.at(-1);
    return batch.length < LIMITS.adminListRows || last === undefined ? all : page(last.name, all);
  };
  return page(null, []);
}

export async function loadSecrets(db: Pick<Database, "select">, box: SecretBox): Promise<StoredSecrets> {
  const rows = await allSecretRows(db);
  const values: Record<string, string> = {};
  const unreadable: string[] = [];
  for (const row of rows) {
    try {
      values[row.name] = box.open(row.name, row.sealed);
    } catch {
      unreadable.push(row.name);
    }
  }
  return { values, unreadable };
}

export async function loadSecret(
  db: Database,
  input: { readonly box: SecretBox; readonly name: string },
): Promise<string | null> {
  const name = secretNameSchema.parse(input.name);
  const [row] = await db.select({ sealed: secrets.sealed }).from(secrets).where(eq(secrets.name, name));
  return row === undefined ? null : input.box.open(name, row.sealed);
}

export type SecretAge = { readonly name: string; readonly updatedAt: Date; readonly rotationDue: boolean };

export async function secretAges(db: Database, now: Date): Promise<SecretAge[]> {
  const rows = await allSecretRows(db);
  const dueBefore = now.getTime() - LIMITS.secretRotationDays * DAY_MS;
  return rows.map((row) => ({
    name: row.name,
    updatedAt: row.updatedAt,
    rotationDue: row.updatedAt.getTime() <= dueBefore,
  }));
}

import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { clientSlugSchema } from "@citeladder/core";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { CLEAN_TEMPLATE_SCHEMA, cleanTables, type CleanTables } from "./clean-schema.ts";
import type { Database } from "./connection.ts";
import { cleanMigrations, clients } from "./schema.ts";
import { grantWarehouseReader } from "./warehouse-reader.ts";

type Executor = Pick<Database, "execute">;

export type CleanMigration = { readonly tag: string; readonly statements: readonly string[] };
export type CleanView = { readonly name: string; readonly statement: string };

const TEMPLATE_NAME = new RegExp(String.raw`\b${CLEAN_TEMPLATE_SCHEMA}\b`, "g");
const VIEW_FILE = /^\d+_([a-z0-9_]+)\.sql$/;

const journalSchema = z.object({ entries: z.array(z.object({ tag: z.string().min(1) })) });
const tagRowSchema = z.object({ tag: z.string() });

function packageFolder(...parts: readonly string[]): string {
  return join(dirname(fileURLToPath(import.meta.url)), "..", ...parts);
}

export function cleanSchemaName(slug: string): string {
  return `c_${clientSlugSchema.parse(slug)}`;
}

export function cleanTablesFor(slug: string): CleanTables {
  return cleanTables(cleanSchemaName(slug));
}

export function cleanMigrationList(): readonly CleanMigration[] {
  const folder = packageFolder("clean", "migrations");
  const journal = journalSchema.parse(JSON.parse(readFileSync(join(folder, "meta", "_journal.json"), "utf8")));
  return journal.entries.map(({ tag }) => ({
    tag,
    statements: readFileSync(join(folder, `${tag}.sql`), "utf8")
      .split("--> statement-breakpoint")
      .map((statement) => statement.trim())
      .filter((statement) => statement !== ""),
  }));
}

export function cleanViewList(): readonly CleanView[] {
  const folder = packageFolder("views");
  return readdirSync(folder)
    .toSorted()
    .flatMap((file) => {
      const name = VIEW_FILE.exec(file)?.[1];
      return name === undefined ? [] : [{ name, statement: readFileSync(join(folder, file), "utf8") }];
    });
}

function forSchema(statement: string, schemaName: string): string {
  return statement.replace(TEMPLATE_NAME, schemaName);
}

async function runInOrder(tx: Executor, statements: readonly string[]): Promise<void> {
  await statements.reduce<Promise<unknown>>(
    (previous, statement) => previous.then(() => tx.execute(sql.raw(statement))),
    Promise.resolve(),
  );
}

async function appliedTags(tx: Executor, slug: string): Promise<ReadonlySet<string>> {
  const rows = await tx.execute(
    sql`select ${cleanMigrations.tag} as tag from ${cleanMigrations} where ${cleanMigrations.clientId} = ${slug}`,
  );
  return new Set(rows.map((row) => tagRowSchema.parse(row).tag));
}

const derivedSchema = z.object({ statement: z.string() });

async function dropDerivedObjects(tx: Executor, schemaName: string): Promise<void> {
  const rows = await tx.execute(sql`
    select format('drop view if exists %I.%I cascade', schemaname, viewname) as statement
    from pg_views where schemaname = ${schemaName}
    union all
    select format('drop function if exists %s cascade', p.oid::regprocedure)
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = ${schemaName}
  `);
  await runInOrder(
    tx,
    rows.map((row) => derivedSchema.parse(row).statement),
  );
}

export async function applyCleanSchema(tx: Executor, slug: string): Promise<readonly string[]> {
  const schemaName = cleanSchemaName(slug);
  const lockKey = `clean:${slug}`;
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${lockKey}))`);
  const done = await appliedTags(tx, slug);
  const pending = cleanMigrationList().filter((migration) => !done.has(migration.tag));
  await runInOrder(
    tx,
    pending.flatMap((migration) => migration.statements.map((statement) => forSchema(statement, schemaName))),
  );
  if (pending.length > 0) {
    await tx.execute(
      sql`insert into ${cleanMigrations} (client_id, tag) values ${sql.join(
        pending.map((migration) => sql`(${slug}, ${migration.tag})`),
        sql`, `,
      )}`,
    );
  }
  await dropDerivedObjects(tx, schemaName);
  await runInOrder(
    tx,
    cleanViewList().map(({ statement }) => forSchema(statement, schemaName)),
  );
  const schema = sql.identifier(schemaName);
  const role = sql.identifier(`agent_ro_${slug}`);
  await tx.execute(sql`grant select on all tables in schema ${schema} to ${role}`);
  await grantWarehouseReader(tx, slug);
  return pending.map((migration) => migration.tag);
}

const clientRowSchema = z.object({ id: z.string() });

export async function migrateClientSchemasInOrder(db: Database): Promise<void> {
  const rows = await db.execute(sql`select ${clients.id} as id from ${clients} order by ${clients.id}`);
  const ids = rows.map((row) => clientRowSchema.parse(row).id);
  await ids.reduce<Promise<unknown>>(
    (previous, id) => previous.then(() => db.transaction((tx) => applyCleanSchema(tx, id))),
    Promise.resolve(),
  );
}

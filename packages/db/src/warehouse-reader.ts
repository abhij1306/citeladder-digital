import { sql } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "./connection.ts";
import { clients } from "./schema.ts";

type Executor = Pick<Database, "execute">;

export const WAREHOUSE_READER_ROLE = "warehouse_reader";

export class UnsafeWarehouseReaderError extends Error {
  constructor() {
    super(`role ${WAREHOUSE_READER_ROLE} exists with admin attributes or memberships; drop it and run db:migrate`);
    this.name = "UnsafeWarehouseReaderError";
  }
}

const passwordSchema = z.string().min(16).max(256);
const roleRowSchema = z.object({ safe: z.boolean() });
const statementSchema = z.object({ statement: z.string() });
const clientRowSchema = z.object({ id: z.string() });

async function readerExists(tx: Executor): Promise<boolean> {
  const rows = await tx.execute(sql`select 1 from pg_roles where rolname = ${WAREHOUSE_READER_ROLE}`);
  return rows.length > 0;
}

export async function grantWarehouseReader(tx: Executor, slug: string): Promise<boolean> {
  if (!(await readerExists(tx))) return false;
  const schema = sql.identifier(`c_${slug}`);
  const role = sql.identifier(WAREHOUSE_READER_ROLE);
  await tx.execute(sql`grant usage on schema ${schema} to ${role}`);
  await tx.execute(sql`grant select on all tables in schema ${schema} to ${role}`);
  return true;
}

async function createReader(tx: Executor): Promise<void> {
  await tx.execute(
    sql.raw(`DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${WAREHOUSE_READER_ROLE}') THEN
    CREATE ROLE ${WAREHOUSE_READER_ROLE} LOGIN;
  END IF;
EXCEPTION WHEN duplicate_object OR unique_violation THEN NULL;
END
$$`),
  );
  const [row] = (
    await tx.execute(sql`
      select not (r.rolsuper or r.rolcreaterole or r.rolcreatedb or r.rolreplication or r.rolbypassrls)
        and not exists (select 1 from pg_auth_members m where m.member = r.oid) as safe
      from pg_roles r where r.rolname = ${WAREHOUSE_READER_ROLE}
    `)
  ).map((value) => roleRowSchema.parse(value));
  if (row?.safe !== true) throw new UnsafeWarehouseReaderError();
}

async function revokeOutsideReporting(db: Database): Promise<void> {
  const rows = await db.execute(sql`
    select format('revoke all on all tables in schema %1$I from %2$I; revoke all on all sequences in schema %1$I from %2$I; revoke all on all functions in schema %1$I from %2$I; revoke all on schema %1$I from %2$I', nspname, ${WAREHOUSE_READER_ROLE}::text) as statement
    from pg_namespace
    where nspname !~ '^c_' and nspname !~ '^pg_' and nspname <> 'information_schema'
  `);
  await rows
    .map((value) => statementSchema.parse(value).statement)
    .reduce<Promise<unknown>>(
      (previous, statement) => previous.then(() => db.execute(sql.raw(statement))),
      Promise.resolve(),
    );
}

export async function ensureWarehouseReader(db: Database, password: string): Promise<number> {
  const secret = passwordSchema.parse(password);
  await createReader(db);
  const [alter] = (
    await db.execute(
      sql`select format('alter role %I with login nosuperuser nocreatedb nocreaterole noreplication nobypassrls password %L', ${WAREHOUSE_READER_ROLE}::text, ${secret}::text) as statement`,
    )
  ).map((value) => statementSchema.parse(value));
  if (alter === undefined) throw new Error("could not build the warehouse reader statement");
  await db.execute(sql.raw(alter.statement));
  const role = sql.identifier(WAREHOUSE_READER_ROLE);
  await db.execute(sql`alter role ${role} set default_transaction_read_only = on`);
  await revokeOutsideReporting(db);
  const [database] = (await db.execute(sql`select current_database() as statement`)).map((value) =>
    statementSchema.parse(value),
  );
  if (database === undefined) throw new Error("current_database() returned no row");
  await db.execute(sql`grant connect on database ${sql.identifier(database.statement)} to ${role}`);
  const ids = (await db.execute(sql`select ${clients.id} as id from ${clients} order by ${clients.id}`)).map(
    (value) => clientRowSchema.parse(value).id,
  );
  await ids.reduce<Promise<unknown>>(
    (previous, id) => previous.then(() => db.transaction((tx) => grantWarehouseReader(tx, id))),
    Promise.resolve(),
  );
  return ids.length;
}

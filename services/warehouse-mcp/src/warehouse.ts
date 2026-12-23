import { clientSlugSchema, LIMITS, type Logger } from "@citeladder/core";
import { pgErrorCode } from "@citeladder/db";
import type { RunContext } from "@citeladder/mcp-host";
import postgres from "postgres";
import { z } from "zod";
import { CONVENTIONS, DESCRIPTIONS } from "./descriptions.ts";

export const DEFAULT_TIMEOUT_MS = 30_000;
export const DEFAULT_ROW_CAP = 5_000;

const HASH_RUN = /[0-9a-f]{64}/gi;
const HASH_MASK = "[hashed]";

export type WarehouseOptions = {
  readonly url: string;
  readonly logger: Logger;
  readonly timeoutMs?: number;
  readonly rowCap?: number;
};

export type Cell = string | number | boolean | null;

export type QueryOutcome =
  | {
      readonly ok: true;
      readonly columns: readonly string[];
      readonly rows: readonly Record<string, Cell>[];
      readonly rowCount: number;
      readonly truncated: boolean;
      readonly maskedHashes: number;
    }
  | { readonly ok: false; readonly code: string; readonly error: string };

export type SchemaColumn = { readonly name: string; readonly type: string };
export type SchemaListing = {
  readonly schema: string;
  readonly conventions: readonly string[];
  readonly relations: readonly {
    readonly name: string;
    readonly kind: "table" | "view";
    readonly description: string | null;
    readonly columns: readonly SchemaColumn[];
  }[];
  readonly functions: readonly {
    readonly name: string;
    readonly arguments: string;
    readonly returns: string;
    readonly description: string | null;
  }[];
};

export type Warehouse = {
  readonly query: (run: RunContext, text: string) => Promise<QueryOutcome>;
  readonly schema: (run: RunContext) => Promise<SchemaListing>;
  readonly close: () => Promise<void>;
};

export class WarehouseNotHardenedError extends Error {
  constructor() {
    super("agent roles can call set_config; run pnpm db:migrate as a superuser before serving warehouse-mcp");
    this.name = "WarehouseNotHardenedError";
  }
}

const guardSchema = z.object({ can_set: z.boolean() });
const columnRowSchema = z.object({ relation: z.string(), kind: z.string(), column: z.string(), type: z.string() });
const functionRowSchema = z.object({ name: z.string(), arguments: z.string(), returns: z.string() });

function hint(code: string, timeoutMs: number, schemaName: string): string {
  switch (code) {
    case "57014":
      return `The query ran longer than ${timeoutMs / 1000} s and was stopped. Aggregate in SQL or narrow the date range.`;
    case "42501":
      return `Permission denied. You can read only schema ${schemaName}; use sql.schema to see what is there.`;
    case "25006":
      return "The warehouse is read-only. Use SELECT only.";
    default:
      return "Fix the SQL and try again; use sql.schema for table and column names.";
  }
}

function rawCell(value: unknown): Cell {
  if (value === null || typeof value === "number" || typeof value === "boolean" || typeof value === "string") {
    return value;
  }
  if (typeof value === "bigint") return value.toString();
  if (value instanceof Date) return value.toISOString();
  return JSON.stringify(value);
}

function maskHashes(text: string): string {
  return text.replace(HASH_RUN, HASH_MASK);
}

function maskCell(cell: Cell): Cell {
  return typeof cell === "string" ? maskHashes(cell) : cell;
}

function withoutTrailingSemicolons(text: string): string {
  const trimmed = text.trimEnd();
  return trimmed.endsWith(";") ? withoutTrailingSemicolons(trimmed.slice(0, -1)) : trimmed;
}

function errorMessage(error: unknown): string {
  return maskHashes(error instanceof Error ? error.message : String(error));
}

function rowsWithin(rows: readonly Record<string, Cell>[], maxChars: number): number {
  let used = 0;
  const cut = rows.findIndex((row) => {
    used += JSON.stringify(row).length + 1;
    return used > maxChars;
  });
  return cut === -1 ? rows.length : cut;
}

export function createWarehouse(options: WarehouseOptions): Warehouse {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const rowCap = options.rowCap ?? DEFAULT_ROW_CAP;
  const sql = postgres(options.url, { max: 10, onnotice: () => undefined });

  async function inClientScope<T>(run: RunContext, work: (tx: postgres.TransactionSql) => Promise<T>): Promise<T> {
    const slug = clientSlugSchema.parse(run.clientId);
    const result = await sql.begin("read only", async (tx) => {
      await tx
        .unsafe(
          `set local role "agent_ro_${slug}"; set local search_path to "c_${slug}"; set local statement_timeout = ${timeoutMs}`,
        )
        .simple();
      const [guard] = await tx`
        select has_function_privilege('pg_catalog.set_config(text, text, boolean)', 'execute') as can_set
      `;
      if (guardSchema.parse(guard).can_set) throw new WarehouseNotHardenedError();
      return work(tx);
    });
    return result as T;
  }

  async function query(run: RunContext, text: string): Promise<QueryOutcome> {
    const started = performance.now();
    const body = withoutTrailingSemicolons(text);
    const log = { client: run.clientId, run: run.runId, query: body };
    try {
      const result = await inClientScope(run, (tx) =>
        tx.unsafe(`select * from (\n${body}\n) as agent_query limit $1`, [rowCap + 1]),
      );
      const columns = result.columns.map((column) => column.name);
      if (new Set(columns).size !== columns.length) {
        options.logger.warn("sql.query", { ...log, status: "error", code: "duplicate_columns" });
        return {
          ok: false,
          code: "duplicate_columns",
          error: `The result has repeated column names (${columns.join(", ")}). Give every column a distinct alias.`,
        };
      }
      const raw = result.slice(0, rowCap).map((row) => columns.map((name) => rawCell(row[name])));
      const capped = raw.map((cells) =>
        Object.fromEntries(cells.map((cell, index) => [columns[index], maskCell(cell)])),
      );
      const kept = rowsWithin(capped, LIMITS.sqlResultChars);
      if (kept === 0 && capped.length > 0) {
        options.logger.warn("sql.query", { ...log, status: "error", code: "result_too_large" });
        return {
          ok: false,
          code: "result_too_large",
          error: `One row is larger than ${LIMITS.sqlResultChars} characters. Select fewer columns or aggregate less into one cell.`,
        };
      }
      const rows = capped.slice(0, kept);
      const maskedHashes = raw
        .slice(0, kept)
        .flat()
        .filter((cell) => maskCell(cell) !== cell).length;
      const truncated = result.length > kept;
      options.logger.info("sql.query", {
        ...log,
        status: "ok",
        rows: rows.length,
        truncated,
        ms: Math.round(performance.now() - started),
      });
      return { ok: true, columns, rows, rowCount: rows.length, truncated, maskedHashes };
    } catch (error) {
      if (error instanceof WarehouseNotHardenedError) {
        options.logger.error("sql.query refused", { ...log, error: error.message });
        return { ok: false, code: "not_hardened", error: "The warehouse is not available. Stop and end the run." };
      }
      const code = pgErrorCode(error);
      const schemaName = `c_${run.clientId}`;
      options.logger.warn("sql.query", { ...log, status: "error", code, ms: Math.round(performance.now() - started) });
      return {
        ok: false,
        code,
        error: `${errorMessage(error)}. ${hint(code, timeoutMs, schemaName)}`,
      };
    }
  }

  async function schema(run: RunContext): Promise<SchemaListing> {
    const [columnRows, functionRows] = await inClientScope(run, (tx) =>
      Promise.all([
        tx`
          select c.table_name as relation, t.table_type as kind, c.column_name as column, c.data_type as type
          from information_schema.columns c
          join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name
          where c.table_schema = current_schema()
          order by c.table_name, c.ordinal_position
        `,
        tx`
          select p.proname as name, pg_get_function_arguments(p.oid) as arguments,
            pg_get_function_result(p.oid) as returns
          from pg_proc p
          where p.pronamespace = current_schema()::regnamespace
          order by p.proname
        `,
      ]),
    );
    const grouped = columnRows
      .map((row) => columnRowSchema.parse(row))
      .reduce(
        (groups, row) => groups.set(row.relation, [...(groups.get(row.relation) ?? []), row]),
        new Map<string, z.infer<typeof columnRowSchema>[]>(),
      );
    return {
      schema: `c_${run.clientId}`,
      conventions: CONVENTIONS,
      relations: [...grouped].map(([name, rows]) => ({
        name,
        kind: rows[0]?.kind === "VIEW" ? "view" : "table",
        description: DESCRIPTIONS[name] ?? null,
        columns: rows.map((row) => ({ name: row.column, type: row.type })),
      })),
      functions: functionRows
        .map((row) => functionRowSchema.parse(row))
        .map((row) => ({ ...row, description: DESCRIPTIONS[row.name] ?? null })),
    };
  }

  return { query, schema, close: () => sql.end({ timeout: 5 }) };
}

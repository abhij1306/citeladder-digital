import { LIMITS } from "@citeladder/core";
import { getTableColumns, getTableName, sql, type SQL } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { z } from "zod";

export const providerId = z.union([z.number().int().nonnegative(), z.string().min(1)]).transform(String);

export const rupeesToPaise = z
  .union([z.number(), z.string().regex(/^-?\d+(\.\d+)?$/)])
  .transform((value) => Math.round(Number(value) * 100))
  .pipe(z.number().int().nonnegative());

export const instant = z.iso.datetime({ offset: true }).transform((value) => new Date(value));

export const isoDay = z.iso.date();

export function withinBytes(value: string | null, limit: number): string | null {
  return value !== null && Buffer.byteLength(value, "utf8") <= limit ? value : null;
}

export function clippedBytes(value: string | null, limit: number): string | null {
  if (value === null || Buffer.byteLength(value, "utf8") <= limit) return value;
  return Buffer.from(value, "utf8")
    .subarray(0, limit)
    .toString("utf8")
    .replace(/\uFFFD$/u, "");
}

export function isBoundedId(value: string): boolean {
  return Buffer.byteLength(value, "utf8") <= LIMITS.externalIdBytes;
}

export function excludedSet(table: PgTable, keys: readonly string[]): Record<string, SQL> {
  return Object.fromEntries(
    Object.entries(getTableColumns(table))
      .filter(([key]) => !keys.includes(key))
      .map(([key, column]) => [key, sql.raw(`excluded."${column.name}"`)]),
  );
}

export function rowChanges(table: PgTable, set: Readonly<Record<string, SQL>>): SQL {
  const stored = Object.entries(getTableColumns(table))
    .filter(([key]) => set[key] !== undefined)
    .map(([key, column]) => ({
      current: sql.raw(`"${getTableName(table)}"."${column.name}"`),
      next: set[key] ?? sql`null`,
    }));
  const row = (values: readonly SQL[]) => sql.join([...values], sql`, `);
  return sql`(${row(stored.map((column) => column.current))}) is distinct from (${row(stored.map((column) => column.next))})`;
}

export function inContactKeyOrder<T extends { readonly contactKey: string }>(rows: readonly T[]): T[] {
  return lastByKey(rows, (row) => row.contactKey).toSorted((left, right) =>
    left.contactKey.localeCompare(right.contactKey),
  );
}

export function lastByKey<T>(rows: readonly T[], keyOf: (row: T) => string): T[] {
  return [...new Map(rows.map((row) => [keyOf(row), row])).values()];
}

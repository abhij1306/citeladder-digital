import { sql, type SQL } from "drizzle-orm";

type Named = { readonly name: string };

export function literal(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

export function oneOf(column: Named, values: readonly string[]): SQL {
  return sql.raw(`"${column.name}" in (${values.map(literal).join(", ")})`);
}

export function maxBytes(column: Named, bytes: number): SQL {
  return sql.raw(`octet_length("${column.name}") <= ${bytes}`);
}

export function nonNegative(...columns: readonly Named[]): SQL {
  return sql.raw(columns.map((column) => `"${column.name}" >= 0`).join(" and "));
}

export function matches(column: Named, pattern: RegExp): SQL {
  return sql.raw(`"${column.name}" ~ ${literal(pattern.source)}`);
}

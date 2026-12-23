import { LIMITS } from "@citeladder/core";
import { toolError, toolResult, type RunContext } from "@citeladder/mcp-host";
import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { Warehouse } from "./warehouse.ts";

const queryInput = z.object({
  sql: z
    .string()
    .trim()
    .min(1)
    .max(LIMITS.sqlQueryChars)
    .describe("One read-only SELECT (CTEs allowed) against this client's schema. No statement separators."),
});

export function createWarehouseServer(warehouse: Warehouse, run: RunContext): McpServer {
  const server = new McpServer({ name: "citeladder-warehouse", version: "1.0.0" });

  server.registerTool(
    "sql.query",
    {
      description: `Run one read-only SELECT on this client's clean warehouse schema (c_${run.clientId}). Runs as the client's agent role, stops after the timeout and returns at most the row cap or ${LIMITS.sqlResultChars} characters of rows, whichever comes first; truncated: true means aggregate more or select fewer columns. Hashed keys come back masked.`,
      inputSchema: queryInput,
      annotations: { readOnlyHint: true },
    },
    async ({ sql }) => {
      const outcome = await warehouse.query(run, sql);
      if (!outcome.ok) return toolError({ code: outcome.code, error: outcome.error });
      return toolResult({
        columns: outcome.columns,
        rows: outcome.rows,
        row_count: outcome.rowCount,
        truncated: outcome.truncated,
        masked_hashes: outcome.maskedHashes,
      });
    },
  );

  server.registerTool(
    "sql.schema",
    {
      description:
        "List this client's tables, views and period functions with columns, descriptions and the warehouse conventions (paise, time zones, nulls, hashed keys).",
      annotations: { readOnlyHint: true },
    },
    async () => toolResult(await warehouse.schema(run)),
  );

  return server;
}

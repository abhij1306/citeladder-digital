import { readdir } from "node:fs/promises";
import { actionSchema, CHECK_KEYS } from "@citeladder/core";
import type { Database } from "@citeladder/db";
import { toolError, toolResult, type RunContext } from "@citeladder/mcp-host";
import { McpServer, type StandardSchemaWithJSON } from "@modelcontextprotocol/server";
import { z } from "zod";
import { createAction, listOpenActions, type CreateOutcome } from "./actions.ts";

export type ActionsDeps = {
  readonly db: Database;
  readonly queryIds: ReadonlySet<string>;
  readonly onCreate?: (run: RunContext, outcome: CreateOutcome) => void;
};

const QUERY_FILE = /^([a-z0-9_]+)\.sql$/;

export class NoMeasurementQueriesError extends Error {
  constructor(folder: string) {
    super(`no <query_id>.sql measurement queries in ${folder}; set MEASUREMENT_QUERIES_DIR or add the queries`);
    this.name = "NoMeasurementQueriesError";
  }
}

export async function loadMeasurementQueryIds(folder: string): Promise<ReadonlySet<string>> {
  const files = await readdir(folder).catch(() => []);
  const ids = new Set(files.flatMap((file) => QUERY_FILE.exec(file)?.[1] ?? []));
  if (ids.size === 0) throw new NoMeasurementQueriesError(folder);
  return ids;
}

const anyObject = z.record(z.string(), z.unknown());

const actionInput: StandardSchemaWithJSON<Record<string, unknown>> = {
  "~standard": { ...anyObject["~standard"], jsonSchema: actionSchema["~standard"].jsonSchema },
};

const listOpenInput = z.object({ check: z.enum(CHECK_KEYS).optional() });

export function createActionsServer(deps: ActionsDeps, run: RunContext): McpServer {
  const server = new McpServer({ name: "citeladder-actions", version: "1.0.0" });

  server.registerTool(
    "actions.create",
    {
      description:
        "Propose one Action for a marketer to review. The only write you can make. Every number in title and finding must appear in evidence. Rejections name the rule and how to fix it.",
      inputSchema: actionInput,
    },
    async (input) => {
      const outcome = await createAction(deps.db, { run, input, queryIds: deps.queryIds });
      deps.onCreate?.(run, outcome);
      return outcome.accepted
        ? toolResult({ accepted: true, action_id: outcome.actionId, remaining_in_run: outcome.remainingInRun })
        : toolError({ accepted: false, rejections: outcome.rejections });
    },
  );

  server.registerTool(
    "actions.list_open",
    {
      description:
        "List this client's open Actions (to review, approved, executing, measuring) with their fingerprints, so you do not raise a duplicate.",
      inputSchema: listOpenInput,
      annotations: { readOnlyHint: true },
    },
    async ({ check }) => {
      const open = await listOpenActions(deps.db, { clientId: run.clientId, check });
      return toolResult({ open, count: open.length });
    },
  );

  return server;
}

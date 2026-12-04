import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { AIRBYTE_SOURCES, type AirbyteSource } from "@citeladder/mocks-server/airbyte";
import { z } from "zod";
import { airbyteConnectionsSchema, type AirbyteClient, type AirbyteConnections } from "./airbyte.ts";
import {
  destinationTemplateSchema,
  provisionConnection,
  sourceTemplateSchema,
  templateValuesSchema,
  withConnection,
  type ConnectionRequest,
  type ProvisionedConnection,
} from "./airbyte-setup.ts";

export function defaultTemplateDir(): string {
  return join(import.meta.dirname, "../../../deploy/airbyte/templates");
}

const argsSchema = z.object({
  client: z.string().min(1),
  source: z.enum(AIRBYTE_SOURCES),
  values: z.string().min(1),
  templates: z.string().min(1).default(defaultTemplateDir),
});
export type ConnectArgs = z.infer<typeof argsSchema>;

export function parseConnectArgs(argv: readonly string[]): ConnectArgs {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      client: { type: "string" },
      source: { type: "string" },
      values: { type: "string" },
      templates: { type: "string" },
    },
    strict: true,
  });
  return argsSchema.parse(values);
}

const workspaceSchema = z.object({ AIRBYTE_WORKSPACE_ID: z.uuid() });
const currentSchema = z
  .string()
  .optional()
  .transform((text) => (text === undefined || text.trim() === "" ? "{}" : text))
  .transform((text, context) => {
    try {
      const value: unknown = JSON.parse(text);
      return value;
    } catch {
      context.addIssue({ code: "custom", message: "AIRBYTE_CONNECTIONS must be JSON" });
      return z.NEVER;
    }
  })
  .pipe(airbyteConnectionsSchema);

async function readJson(path: string): Promise<unknown> {
  return JSON.parse(await readFile(path, "utf8"));
}

export async function connectionRequest(args: ConnectArgs, env: NodeJS.ProcessEnv): Promise<ConnectionRequest> {
  const source: AirbyteSource = args.source;
  const [sourceTemplate, destination, values] = await Promise.all([
    readJson(join(args.templates, `${source}.json`)),
    readJson(join(args.templates, "destination.json")),
    readJson(args.values),
  ]);
  return {
    workspaceId: workspaceSchema.parse(env).AIRBYTE_WORKSPACE_ID,
    client: args.client,
    source: sourceTemplateSchema.parse(sourceTemplate),
    destination: destinationTemplateSchema.parse(destination),
    values: templateValuesSchema.parse(values),
  };
}

export type ConnectResult = {
  readonly provisioned: ProvisionedConnection;
  readonly connections: AirbyteConnections;
};

export async function connectClient(
  api: AirbyteClient,
  input: { readonly args: ConnectArgs; readonly env: NodeJS.ProcessEnv },
): Promise<ConnectResult> {
  const current = currentSchema.parse(input.env["AIRBYTE_CONNECTIONS"]);
  const provisioned = await provisionConnection(api, await connectionRequest(input.args, input.env));
  return { provisioned, connections: withConnection(current, provisioned) };
}

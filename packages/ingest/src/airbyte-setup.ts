import { clientObjects } from "@citeladder/db";
import { AIRBYTE_SOURCES, type AirbyteSource } from "@citeladder/mocks-server/airbyte";
import { z } from "zod";
import type { AirbyteClient, AirbyteConnections } from "./airbyte.ts";
import { INGEST_TARGETS, TARGET_SOURCES, type IngestTarget } from "./ingestor.ts";

type Json = string | number | boolean | null | readonly Json[] | { readonly [key: string]: Json };

const jsonSchema: z.ZodType<Json> = z.lazy(() =>
  z.union([z.string(), z.number(), z.boolean(), z.null(), z.array(jsonSchema), z.record(z.string(), jsonSchema)]),
);
const jsonObjectSchema = z.record(z.string(), jsonSchema);

export const SYNC_MODES = [
  "full_refresh_overwrite",
  "full_refresh_append",
  "incremental_append",
  "incremental_deduped_history",
] as const;

export const sourceTemplateSchema = z.object({
  source: z.enum(AIRBYTE_SOURCES),
  configuration: jsonObjectSchema,
  streams: z.array(z.object({ name: z.string().regex(/^[a-z0-9_]+$/), syncMode: z.enum(SYNC_MODES) })).min(1),
});
export type SourceTemplate = z.infer<typeof sourceTemplateSchema>;

export const destinationTemplateSchema = z.object({ configuration: jsonObjectSchema });
export type DestinationTemplate = z.infer<typeof destinationTemplateSchema>;

export const templateValuesSchema = jsonObjectSchema;
export type TemplateValues = z.infer<typeof templateValuesSchema>;

const PLACEHOLDER = /\{\{([a-z0-9_]+)\}\}/g;
const WHOLE_PLACEHOLDER = /^\{\{([a-z0-9_]+)\}\}$/;

export class MissingTemplateValuesError extends Error {
  readonly names: readonly string[];

  constructor(names: readonly string[]) {
    super(`missing template values: ${names.join(", ")}`);
    this.name = "MissingTemplateValuesError";
    this.names = names;
  }
}

function placeholders(value: Json): string[] {
  if (typeof value === "string") return [...value.matchAll(PLACEHOLDER)].map((match) => match[1] ?? "");
  if (Array.isArray(value)) return value.flatMap(placeholders);
  if (value !== null && typeof value === "object") return Object.values(value).flatMap(placeholders);
  return [];
}

function fill(value: Json, values: TemplateValues): Json {
  if (typeof value === "string") {
    const whole = WHOLE_PLACEHOLDER.exec(value)?.[1];
    if (whole !== undefined) return values[whole] ?? null;
    return value.replaceAll(PLACEHOLDER, (_match, name: string) => String(values[name]));
  }
  if (Array.isArray(value)) return value.map((item) => fill(item, values));
  if (value !== null && typeof value === "object")
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, fill(item, values)]));
  return value;
}

function embedded(value: Json): string[] {
  if (typeof value === "string") return WHOLE_PLACEHOLDER.test(value) ? [] : placeholders(value);
  if (Array.isArray(value)) return value.flatMap(embedded);
  if (value !== null && typeof value === "object") return Object.values(value).flatMap(embedded);
  return [];
}

function byName(left: string, right: string): number {
  return left.localeCompare(right);
}

export function renderTemplate(template: Readonly<Record<string, Json>>, values: TemplateValues): Record<string, Json> {
  const missing = [...new Set(placeholders(template))].filter((name) => values[name] === undefined).sort(byName);
  if (missing.length > 0) throw new MissingTemplateValuesError(missing);
  const notText = [...new Set(embedded(template))]
    .filter((name) => !["string", "number"].includes(typeof values[name]))
    .sort(byName);
  if (notText.length > 0)
    throw new RangeError(`template values used inside text must be strings or numbers: ${notText.join(", ")}`);
  return jsonObjectSchema.parse(fill(template, values));
}

export function targetOf(source: AirbyteSource): IngestTarget {
  const target = INGEST_TARGETS.find((candidate) => TARGET_SOURCES[candidate].includes(source));
  if (target === undefined) throw new RangeError(`no ingest target reads ${source}`);
  return target;
}

const LIST_LIMIT = 100;
const MAX_PAGES = 50;
const namedSchema = z.object({ name: z.string() }).loose();
const listSchema = z.object({ data: z.array(namedSchema) });

type Kind = { readonly path: "/sources" | "/destinations" | "/connections"; readonly id: string };
const SOURCES: Kind = { path: "/sources", id: "sourceId" };
const DESTINATIONS: Kind = { path: "/destinations", id: "destinationId" };
const CONNECTIONS: Kind = { path: "/connections", id: "connectionId" };

function idOf(kind: Kind, value: unknown): string {
  return z
    .object({ [kind.id]: z.uuid() })
    .transform((parsed) => String(parsed[kind.id]))
    .parse(value);
}

async function findByName(api: AirbyteClient, lookup: { kind: Kind; workspaceId: string; name: string }) {
  const page = async (index: number): Promise<string | undefined> => {
    const query = new URLSearchParams({
      workspaceIds: lookup.workspaceId,
      limit: String(LIST_LIMIT),
      offset: String(index * LIST_LIMIT),
    });
    const { data } = listSchema.parse(await api.getJson(`${lookup.kind.path}?${query.toString()}`));
    const found = data.find((item) => item.name === lookup.name);
    if (found !== undefined) return idOf(lookup.kind, found);
    if (data.length < LIST_LIMIT || index + 1 >= MAX_PAGES) return undefined;
    return page(index + 1);
  };
  return page(0);
}

export type Ensured = { readonly id: string; readonly created: boolean };

type Bodies = { readonly create: Record<string, Json>; readonly update: Record<string, Json> };

async function ensure(
  api: AirbyteClient,
  lookup: { kind: Kind; workspaceId: string; name: string },
  bodies: Bodies,
): Promise<Ensured> {
  const existing = await findByName(api, lookup);
  if (existing !== undefined) {
    await api.sendJson(`${lookup.kind.path}/${encodeURIComponent(existing)}`, "PATCH", bodies.update);
    return { id: existing, created: false };
  }
  const created = await api.sendJson(lookup.kind.path, "POST", { ...bodies.create, name: lookup.name });
  return { id: idOf(lookup.kind, created), created: true };
}

export type ConnectionRequest = {
  readonly workspaceId: string;
  readonly client: string;
  readonly source: SourceTemplate;
  readonly destination: DestinationTemplate;
  readonly values: TemplateValues;
};

export type ProvisionedConnection = {
  readonly client: string;
  readonly target: IngestTarget;
  readonly source: Ensured;
  readonly destination: Ensured;
  readonly connection: Ensured;
};

export function airbyteNames(client: string, source: AirbyteSource) {
  const { rawSchema } = clientObjects(client);
  return {
    rawSchema,
    source: `citeladder ${client} ${source}`,
    destination: `citeladder ${rawSchema}`,
    connection: `citeladder ${client} ${source} to ${rawSchema}`,
  };
}

export async function provisionConnection(
  api: AirbyteClient,
  request: ConnectionRequest,
): Promise<ProvisionedConnection> {
  const sourceName = request.source.source;
  const names = airbyteNames(request.client, sourceName);
  const values = { ...request.values, client: request.client, raw_schema: names.rawSchema };
  const sourceConfiguration = renderTemplate(request.source.configuration, values);
  const destinationConfiguration = renderTemplate(request.destination.configuration, values);
  const workspaceId = request.workspaceId;
  const [source, destination] = await Promise.all([
    ensure(
      api,
      { kind: SOURCES, workspaceId, name: names.source },
      {
        create: { workspaceId, configuration: sourceConfiguration },
        update: { configuration: sourceConfiguration },
      },
    ),
    ensure(
      api,
      { kind: DESTINATIONS, workspaceId, name: names.destination },
      {
        create: { workspaceId, configuration: destinationConfiguration },
        update: { configuration: destinationConfiguration },
      },
    ),
  ]);
  const settings: Record<string, Json> = {
    namespaceDefinition: "custom_format",
    namespaceFormat: sourceName,
    prefix: "",
    schedule: { scheduleType: "manual" },
    nonBreakingSchemaUpdatesBehavior: "propagate_columns",
    configurations: { streams: request.source.streams.map((stream) => ({ ...stream })) },
  };
  const connection = await ensure(
    api,
    { kind: CONNECTIONS, workspaceId, name: names.connection },
    {
      create: { ...settings, sourceId: source.id, destinationId: destination.id },
      update: settings,
    },
  );
  return { client: request.client, target: targetOf(sourceName), source, destination, connection };
}

export function withConnection(current: AirbyteConnections, provisioned: ProvisionedConnection): AirbyteConnections {
  const forClient = current[provisioned.client] ?? {};
  const ids = forClient[provisioned.target] ?? [];
  const next = ids.includes(provisioned.connection.id) ? ids : [...ids, provisioned.connection.id];
  return { ...current, [provisioned.client]: { ...forClient, [provisioned.target]: next } };
}

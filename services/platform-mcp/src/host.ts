import { blankToNull, EngineHttpError, type HttpSettings } from "@citeladder/adapters/kit";
import {
  LIMITS,
  PLATFORM_TOOL_ANNOTATIONS,
  PLATFORM_TOOLS,
  toolWindowInput,
  windowError,
  type ConnectionKind,
  type Logger,
  type PlatformToolInput,
  type PlatformToolName,
} from "@citeladder/core";
import { toolError, toolResult, type RunContext } from "@citeladder/mcp-host";
import type { CallToolResult, McpServer } from "@modelcontextprotocol/server";
import type { GoogleTokens } from "@citeladder/adapters/google-oauth";
import type { Settings, SettingsSource } from "./settings.ts";

export type Access<T> =
  | { readonly kind: "connected"; readonly target: T }
  | { readonly kind: "not_connected"; readonly missing: readonly string[] };

export type ConnectContext = {
  readonly clientId: string;
  readonly http: HttpSettings;
  readonly tokens: GoogleTokens;
};

export type ToolHandler<T, N extends PlatformToolName> = (
  target: T,
  input: PlatformToolInput<N>,
) => Promise<Record<string, unknown>>;

export type Registrar<T> = <N extends PlatformToolName>(name: N, handler: ToolHandler<T, N>) => void;

export type PlatformDefinition<T> = {
  readonly kind: ConnectionKind;
  readonly label: string;
  readonly connect: (env: Settings, context: ConnectContext) => Access<T>;
  readonly register: (registrar: Registrar<T>) => void;
};

export type RateLimiter = { readonly take: (key: string) => boolean };

export type GatewayDeps = {
  readonly settings: SettingsSource;
  readonly http: HttpSettings;
  readonly tokens: GoogleTokens;
  readonly limiter: RateLimiter;
  readonly logger: Logger;
};

export type MountPlatform = (
  server: McpServer,
  scope: { readonly run: RunContext; readonly deps: GatewayDeps },
) => void;

export const NUMERIC_ID = /^\d{1,20}$/;

export class ToolInputError extends Error {}

export class NoDataError extends Error {}

export function readCapError(label: string): ToolInputError {
  return new ToolInputError(
    `${label} returned more than ${LIMITS.platformReadRows} rows; narrow the window or filter to one campaign`,
  );
}

export function byKey<T>(rows: readonly T[], key: (row: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const id = key(row);
    const group = groups.get(id);
    if (group === undefined) groups.set(id, [row]);
    else group.push(row);
  }
  return groups;
}

export function requireSettings(values: Settings, ids: readonly string[] = []) {
  const present = new Map(Object.entries(values).map(([name, value]) => [name, blankToNull(value)]));
  const invalid = (name: string) =>
    ids.includes(name) && !NUMERIC_ID.test((present.get(name) ?? "").replaceAll("-", ""));
  const missing = [...present].filter(([name, value]) => value === null || invalid(name)).map(([name]) => name);
  return { value: (name: string) => present.get(name) ?? "", missing };
}

export function createRateLimiter(input: {
  readonly limit: number;
  readonly windowMs: number;
  readonly now?: () => number;
}) {
  const now = input.now ?? Date.now;
  const windows = new Map<string, { start: number; count: number }>();
  return {
    take: (key: string) => {
      const at = now();
      const current = windows.get(key);
      if (current === undefined || at - current.start >= input.windowMs) {
        windows.set(key, { start: at, count: 1 });
        return true;
      }
      current.count += 1;
      return current.count <= input.limit;
    },
  };
}

const EMAIL = /[\w.+-]{1,64}@[\w-]{1,63}(?:\.[\w-]{1,63}){1,8}/g;
const PHONE = /\+?\d(?:[\s-]?\d){9,14}/g;
const PHONE_FIELDS = new Set(["search_term"]);
const REDACTED = "[redacted]";

function scrubValue(value: unknown, key: string): unknown {
  if (typeof value === "string") {
    const noEmail = value.replace(EMAIL, REDACTED);
    return PHONE_FIELDS.has(key) ? noEmail.replace(PHONE, REDACTED) : noEmail;
  }
  if (Array.isArray(value)) return value.map((item) => scrubValue(item, key));
  if (typeof value === "object" && value !== null) return scrubPersonalData({ ...value });
  return value;
}

export function scrubPersonalData(record: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(record).map(([field, item]) => [field, scrubValue(item, field)]));
}

function totalRows(data: Record<string, unknown>): number | null {
  return typeof data["total_rows"] === "number" ? data["total_rows"] : null;
}

function upstreamFailure(error: unknown, label: string) {
  if (error instanceof ToolInputError) return { code: "invalid_input", error: error.message, log: error.message };
  if (error instanceof NoDataError) return { code: "no_data", error: error.message, log: error.message };
  if (error instanceof EngineHttpError) {
    return { code: "upstream_error", error: `${label} answered HTTP ${error.status}`, log: error.body };
  }
  const message = error instanceof Error ? error.message : String(error);
  return { code: "upstream_error", error: `${label} could not be read`, log: message };
}

async function runTool<T, N extends PlatformToolName>(
  scope: { readonly run: RunContext; readonly deps: GatewayDeps },
  call: { readonly definition: PlatformDefinition<T>; readonly name: N; readonly input: PlatformToolInput<N> },
  handler: ToolHandler<T, N>,
): Promise<CallToolResult> {
  const { run, deps } = scope;
  const { definition, name, input } = call;
  const started = Date.now();
  const audit = (outcome: string, fields: Record<string, string | number | null> = {}) =>
    deps.logger.info("platform tool", {
      client: run.clientId,
      run: run.runId,
      platform: definition.kind,
      tool: name,
      outcome,
      ms: Date.now() - started,
      ...fields,
    });
  const window = toolWindowInput.safeParse(input);
  const invalid = window.success ? windowError(window.data) : undefined;
  if (invalid !== undefined) {
    audit("invalid_input", { error: invalid });
    return toolError({ code: "invalid_input", error: invalid });
  }
  if (!deps.limiter.take(`${run.clientId}:${definition.kind}`)) {
    audit("rate_limited");
    return toolError({ code: "rate_limited", error: `Too many ${definition.label} calls this minute; wait and retry` });
  }
  try {
    const access = definition.connect(await deps.settings(), {
      clientId: run.clientId,
      http: deps.http,
      tokens: deps.tokens,
    });
    if (access.kind === "not_connected") {
      audit("not_connected", { missing: access.missing.join(",") });
      return toolError({
        code: "not_connected",
        error: `${definition.label} is not connected for this client. Do not call its tools again in this run.`,
      });
    }
    const data = await handler(access.target, input);
    audit("ok", { rows: totalRows(data) });
    return toolResult(scrubPersonalData(window.success ? { window: window.data, ...data } : data));
  } catch (error) {
    const failure = upstreamFailure(error, definition.label);
    audit(failure.code, { error: failure.log.slice(0, 500) });
    return toolError({ code: failure.code, error: failure.error });
  }
}

export function definePlatform<T>(definition: PlatformDefinition<T>): MountPlatform {
  return (server, scope) => {
    definition.register((name, handler) => {
      server.registerTool(
        name,
        {
          description: PLATFORM_TOOLS[name].description,
          inputSchema: PLATFORM_TOOLS[name].inputSchema,
          annotations: PLATFORM_TOOL_ANNOTATIONS,
        },
        (input) => runTool(scope, { definition, name, input }, handler),
      );
    });
  };
}

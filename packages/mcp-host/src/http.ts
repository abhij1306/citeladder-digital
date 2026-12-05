import type { Logger } from "@citeladder/core";
import { serve, type ServerType } from "@hono/node-server";
import { createMcpHandler, type McpServer } from "@modelcontextprotocol/server";
import { runContextSchema, verifyRunToken, type RunContext } from "./run-token.ts";

export const MCP_PATH = "/mcp";
export const HEALTH_PATH = "/health";
export const DEFAULT_MCP_PORT = 8080;

export type RunServerFactory = (run: RunContext) => McpServer;

export type McpFetchOptions = {
  readonly secret: string;
  readonly factory: RunServerFactory;
  readonly logger: Logger;
  readonly path?: string;
};

const BEARER = /^Bearer\s+(\S+)$/i;

function jsonResponse(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

function bearerToken(request: Request): string | undefined {
  return BEARER.exec(request.headers.get("authorization") ?? "")?.[1];
}

export function createMcpFetch(options: McpFetchOptions): (request: Request) => Promise<Response> {
  const handler = createMcpHandler(
    (ctx) => {
      const run = runContextSchema.safeParse(ctx.authInfo?.extra?.["run"]);
      if (!run.success) throw new Error("request reached the MCP handler without a verified run token");
      return options.factory(run.data);
    },
    { onerror: (error: Error) => options.logger.error("mcp handler error", { error: error.message }) },
  );
  return async (request) => {
    const path = new URL(request.url).pathname;
    if (path === HEALTH_PATH) return jsonResponse(200, { ok: true });
    if (path !== (options.path ?? MCP_PATH)) return jsonResponse(404, { error: "not_found" });
    const token = bearerToken(request);
    const run = token === undefined ? undefined : verifyRunToken(token, options.secret);
    if (token === undefined || run === undefined) {
      return jsonResponse(401, { error: "invalid_token" }, { "www-authenticate": 'Bearer error="invalid_token"' });
    }
    return handler.fetch(request, {
      authInfo: {
        token,
        clientId: run.clientId,
        scopes: [],
        expiresAt: run.expiresAt,
        extra: { run },
      },
    });
  };
}

export type ListenOptions = McpFetchOptions & { readonly port: number; readonly host: string };

export function listenMcp(options: ListenOptions): Promise<ServerType> {
  const fetch = createMcpFetch(options);
  return new Promise((resolve) => {
    const server = serve({ fetch, port: options.port, hostname: options.host }, (info) => {
      options.logger.info("mcp listening", { port: info.port, host: options.host });
      resolve(server);
    });
  });
}

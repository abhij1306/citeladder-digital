import { PLATFORM_MCP_SERVERS, type PlatformMcpServer } from "@citeladder/core";
import { createMcpFetch, HEALTH_PATH, type RunContext } from "@citeladder/mcp-host";
import { McpServer } from "@modelcontextprotocol/server";
import { citeladderPlatform } from "./citeladder.ts";
import { ga4Platform } from "./ga4.ts";
import { googleAdsPlatform } from "./google-ads.ts";
import type { GatewayDeps, MountPlatform } from "./host.ts";
import { metaAdsPlatform } from "./meta-ads.ts";

const PLATFORMS: Readonly<Record<PlatformMcpServer, MountPlatform>> = {
  "google-ads": googleAdsPlatform,
  "meta-ads": metaAdsPlatform,
  ga4: ga4Platform,
  citeladder: citeladderPlatform,
};

export function platformMcpPath(server: PlatformMcpServer): string {
  return `/${server}/mcp`;
}

export function createPlatformServer(
  server: PlatformMcpServer,
  input: { readonly run: RunContext; readonly deps: GatewayDeps },
): McpServer {
  const mcp = new McpServer({ name: `citeladder-platform-${server}`, version: "1.0.0" });
  PLATFORMS[server](mcp, input);
  return mcp;
}

export function createGatewayFetch(input: { readonly secret: string; readonly deps: GatewayDeps }) {
  const routes = new Map(
    PLATFORM_MCP_SERVERS.map((server) => [
      platformMcpPath(server),
      createMcpFetch({
        secret: input.secret,
        logger: input.deps.logger,
        path: platformMcpPath(server),
        factory: (run) => createPlatformServer(server, { run, deps: input.deps }),
      }),
    ]),
  );
  return (request: Request): Promise<Response> => {
    const path = new URL(request.url).pathname;
    if (path === HEALTH_PATH) return Promise.resolve(Response.json({ ok: true }));
    const route = routes.get(path);
    return route === undefined
      ? Promise.resolve(Response.json({ error: "not_found" }, { status: 404 }))
      : route(request);
  };
}

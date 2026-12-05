import { createMcpHandler } from "@modelcontextprotocol/server";
import { Hono } from "hono";
import { hasBearer } from "../platform.ts";
import type { MockStore } from "../store.ts";
import { PLATFORM_MCP_SERVERS } from "@citeladder/core";
import { createMockMcpServer } from "./tools.ts";

export const MOCK_MCP_PREFIX = "/mcp";

export function mockMcpRoutes(store: MockStore) {
  const app = new Hono();
  for (const name of PLATFORM_MCP_SERVERS) {
    const handler = createMcpHandler(() => createMockMcpServer(name, store.state().data));
    app.all(`/${name}`, (c) => {
      if (!hasBearer(c)) {
        return c.json({ error: "invalid_token" }, 401, { "www-authenticate": 'Bearer error="invalid_token"' });
      }
      return handler.fetch(c.req.raw);
    });
  }
  return app;
}

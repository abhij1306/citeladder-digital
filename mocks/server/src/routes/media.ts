import { createHash } from "node:crypto";
import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { Hono } from "hono";
import { z } from "zod";
import { solidPng } from "../../../fixtures/competitors.ts";
import { hasBearer } from "../platform.ts";

export const MEDIA_PREFIX = "/media";
const MAX_CANDIDATES = 4;
const COLOR_BYTES = 3;

function candidates(prompt: string, count: number): string[] {
  return Array.from({ length: count }, (_, index) => {
    const digest = createHash("sha256").update(`${prompt}#${index}`).digest();
    return Buffer.from(solidPng(digest.readUIntBE(0, COLOR_BYTES))).toString("base64");
  });
}

const apiBodySchema = z.object({
  model: z.string().min(1),
  prompt: z.string().min(1),
  n: z.number().int().min(1).max(MAX_CANDIDATES),
});

function mediaMcpServer(): McpServer {
  const server = new McpServer({ name: "mock-media", version: "1.0.0" });
  server.registerTool(
    "generate_image",
    {
      description: "Generate still images from a prompt. Each call uses paid credits.",
      inputSchema: z.object({
        prompt: z.string().min(1),
        model: z.string().min(1).optional(),
        count: z.number().int().min(1).max(MAX_CANDIDATES).default(1),
      }),
    },
    (input) => ({
      content: candidates(input.prompt, input.count).map((data) => ({
        type: "image" as const,
        data,
        mimeType: "image/png",
      })),
    }),
  );
  return server;
}

function unauthorized() {
  return Response.json({ error: "invalid_token" }, { status: 401, headers: { "www-authenticate": "Bearer" } });
}

export function mediaRoutes() {
  const app = new Hono();
  const mcp = createMcpHandler(mediaMcpServer);
  app.post("/v1/images/generations", async (c) => {
    if (!hasBearer(c)) return unauthorized();
    const body = apiBodySchema.safeParse(await c.req.json<unknown>().catch(() => null));
    if (!body.success) return c.json({ error: "invalid_request" }, 400);
    return c.json({
      model: body.data.model,
      data: candidates(body.data.prompt, body.data.n).map((b64) => ({ b64_json: b64, mime_type: "image/png" })),
    });
  });
  app.all("/mcp", (c) => (hasBearer(c) ? mcp.fetch(c.req.raw) : unauthorized()));
  return app;
}

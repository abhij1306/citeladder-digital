import { createHash, randomUUID } from "node:crypto";
import { LIMITS } from "@citeladder/core";
import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { Hono, type Context } from "hono";
import { z } from "zod";
import { solidPng } from "../../../fixtures/competitors.ts";
import { shortVideo } from "../../../fixtures/short-video.ts";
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

const RUNWAY_VERSION = "2024-11-06";
const videoFields = {
  model: z.string().min(1),
  promptText: z.string().min(1).max(LIMITS.adPromptChars),
  ratio: z.enum(["720:1280", "1280:720"]),
  duration: z.number().int().min(2).max(LIMITS.videoSecondsMax),
};
const textToVideoSchema = z.object(videoFields).strict();
const imageToVideoSchema = z.object({ ...videoFields, promptImage: z.string().regex(/^data:image\//) }).strict();

type MockTask = { polls: number; readonly prompt: string };

function runwayRoutes() {
  const app = new Hono();
  const tasks = new Map<string, MockTask>();
  app.use("/v1/*", async (c, next) => {
    if (!hasBearer(c)) return c.json({ error: "Invalid API key" }, 401);
    if (c.req.header("x-runway-version") !== RUNWAY_VERSION) return c.json({ error: "Missing X-Runway-Version" }, 400);
    return next();
  });
  const start = (schema: typeof textToVideoSchema | typeof imageToVideoSchema) => async (c: Context) => {
    const body = schema.safeParse(await c.req.json<unknown>().catch(() => null));
    if (!body.success) return c.json({ error: "Validation of body failed" }, 400);
    const id = randomUUID();
    tasks.set(id, { polls: 0, prompt: body.data.promptText });
    return c.json({ id, estimatedCost: { credits: 60 } });
  };
  app.post("/v1/text_to_video", start(textToVideoSchema));
  app.post("/v1/image_to_video", start(imageToVideoSchema));
  app.get("/v1/tasks/:id", (c) => {
    const id = c.req.param("id");
    const task = tasks.get(id);
    if (task === undefined) return c.json({ error: "Not found" }, 404);
    task.polls += 1;
    const base = { id, createdAt: "2026-12-23T00:00:00.000Z" };
    if (task.prompt.includes("unsafe scene")) {
      const refusal = { failure: "Refused", failureCode: "SAFETY.INPUT.TEXT", cost: { credits: 60 } };
      return c.json({ ...base, status: "FAILED", ...refusal });
    }
    if (task.polls === 1 || task.prompt.includes("never ends")) {
      return c.json({ ...base, status: "RUNNING", progress: 0.4, estimatedCost: { credits: 60 } });
    }
    const output = [new URL(`output/${id}.mp4`, c.req.url.replace(/v1\/tasks\/.*$/, "")).toString()];
    return c.json({ ...base, status: "SUCCEEDED", output, cost: { credits: 60 } });
  });
  app.delete("/v1/tasks/:id", (c) => {
    tasks.delete(c.req.param("id"));
    return c.body(null, 204);
  });
  app.get("/output/:file", (c) =>
    c.req.header("authorization") === undefined
      ? c.body(shortVideo(), 200, { "content-type": "video/mp4" })
      : c.json({ error: "the API key must not reach the file host" }, 400),
  );
  return app;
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
  app.route("/runway", runwayRoutes());
  app.all("/mcp", (c) => (hasBearer(c) ? mcp.fetch(c.req.raw) : unauthorized()));
  return app;
}

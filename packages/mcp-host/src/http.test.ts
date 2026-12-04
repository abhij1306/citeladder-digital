import type { AddressInfo } from "node:net";
import { randomUUID } from "node:crypto";
import { createLogger } from "@citeladder/core";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { McpServer } from "@modelcontextprotocol/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { listenMcp, MCP_PATH, signRunToken, toolResult, verifyRunToken, type RunContext } from "./index.ts";

const secret = "s".repeat(32);
const lines: string[] = [];
const logger = createLogger("test", (line) => lines.push(line));
const run: RunContext = { clientId: "acme", runId: randomUUID(), expiresAt: Math.floor(Date.now() / 1000) + 600 };

function whoamiServer(context: RunContext): McpServer {
  const server = new McpServer({ name: "whoami", version: "0.0.0" });
  server.registerTool("whoami", { description: "Returns the run" }, () => toolResult({ client_id: context.clientId }));
  return server;
}

describe("run tokens", () => {
  it("round-trips a signed context", () => {
    expect(verifyRunToken(signRunToken(run, secret), secret)).toEqual(run);
  });

  it("rejects a tampered, foreign or expired token", () => {
    const token = signRunToken(run, secret);
    const [payload, mac] = token.split(".");
    const forged = Buffer.from(JSON.stringify({ ...run, clientId: "other" })).toString("base64url");
    expect(verifyRunToken(`${forged}.${mac}`, secret)).toBeUndefined();
    expect(verifyRunToken(`${payload}.${mac}.x`, secret)).toBeUndefined();
    expect(verifyRunToken(token, "t".repeat(32))).toBeUndefined();
    expect(verifyRunToken(token, secret, (run.expiresAt + 1) * 1000)).toBeUndefined();
  });

  it("refuses a short secret", () => {
    expect(() => signRunToken(run, "short")).toThrow(/at least 32 bytes/);
  });
});

describe("listenMcp", () => {
  let base = "";
  let close = () => Promise.resolve();

  beforeAll(async () => {
    const server = await listenMcp({ secret, logger, port: 0, host: "127.0.0.1", factory: whoamiServer });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    close = () => new Promise((resolve) => server.close(() => resolve()));
  });

  afterAll(() => close());

  it("answers health checks and 401 without a valid run token", async () => {
    expect((await fetch(`${base}/healthz`)).status).toBe(200);
    const denied = await fetch(`${base}${MCP_PATH}`, { method: "POST", body: "{}" });
    expect(denied.status).toBe(401);
    const forged = await fetch(`${base}${MCP_PATH}`, {
      method: "POST",
      body: "{}",
      headers: { authorization: `Bearer ${signRunToken(run, "t".repeat(32))}` },
    });
    expect(forged.status).toBe(401);
  });

  it("serves tools bound to the token's run", async () => {
    const client = new Client({ name: "test", version: "0.0.0" });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${base}${MCP_PATH}`), {
        requestInit: { headers: { authorization: `Bearer ${signRunToken(run, secret)}` } },
      }),
    );
    const result = await client.callTool({ name: "whoami", arguments: {} });
    expect(result.structuredContent).toEqual({ client_id: "acme" });
    await client.close();
  });
});

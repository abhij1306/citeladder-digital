import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { configFromEnv, DEFAULT_HEALTH_PORT } from "./config.ts";
import { listenHealth } from "./health.ts";

const env = {
  DATABASE_URL: "postgres://postgres:postgres@localhost:5432/citeladder",
  REDIS_URL: "redis://localhost:6379",
  CONTACT_KEY_SECRET: "test-only-contact-key-secret",
};

describe("worker health endpoint", () => {
  const closers: (() => void)[] = [];

  afterEach(() => {
    for (const close of closers.splice(0)) close();
  });

  async function serve(probe: () => Promise<boolean>): Promise<string> {
    const server = await listenHealth(0, probe);
    closers.push(() => server.close());
    const { port } = z.object({ port: z.number() }).parse(server.address());
    return `http://127.0.0.1:${port}`;
  }

  it("answers 200 while the probe passes and 503 when it fails or throws", async () => {
    const answers = [true, false];
    const base = await serve(() => {
      const next = answers.shift();
      return next === undefined ? Promise.reject(new Error("database down")) : Promise.resolve(next);
    });
    const status = async () => (await fetch(`${base}/health`)).status;
    expect(await status()).toBe(200);
    expect(await status()).toBe(503);
    expect(await status()).toBe(503);
  });

  it("answers 503 when the probe hangs past its timeout", async () => {
    const server = await listenHealth(0, () => new Promise<boolean>(() => undefined), 50);
    closers.push(() => server.close());
    const { port } = z.object({ port: z.number() }).parse(server.address());
    expect((await fetch(`http://127.0.0.1:${port}/health`)).status).toBe(503);
  });

  it("answers 404 off the health path", async () => {
    const base = await serve(() => Promise.resolve(true));
    expect((await fetch(`${base}/metrics`)).status).toBe(404);
    expect((await fetch(`${base}/health`, { method: "POST" })).status).toBe(404);
  });

  it("reads HEALTH_PORT, defaulting to 8080 when unset or blank", () => {
    expect(configFromEnv({ ...env, HEALTH_PORT: "9100" }).healthPort).toBe(9100);
    expect(configFromEnv({ ...env, HEALTH_PORT: " " }).healthPort).toBe(DEFAULT_HEALTH_PORT);
    expect(configFromEnv(env)).toMatchObject({ healthPort: 8080, ingestMode: "fixture" });
    expect(() => configFromEnv({ ...env, HEALTH_PORT: "0" })).toThrow();
  });
});

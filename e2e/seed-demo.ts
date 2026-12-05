import { execFileSync, spawn, type ChildProcess } from "node:child_process";

export const E2E_MOCKS_PORT = process.env["E2E_MOCKS_PORT"] ?? "4733";
export const E2E_GENERATOR_SECRETS = { MEDIA_GENERATOR_API_KEY: "e2e-api-key", MEDIA_GENERATOR_TOKEN: "e2e-mcp-token" };

function start(script: string, env: NodeJS.ProcessEnv): ChildProcess {
  return spawn("node", [script], { env: { ...process.env, ...env }, stdio: "ignore" });
}

export default function seedDemo(): (() => void) | undefined {
  if (!process.env["DATABASE_URL"]) return undefined;
  execFileSync("pnpm", ["--filter", "@citeladder/worker", "db:seed"], { stdio: "ignore", timeout: 180_000 });
  if (!process.env["REDIS_URL"]) return undefined;
  const children = [
    start("mocks/server/src/main.ts", { MOCKS_PORT: E2E_MOCKS_PORT, MOCKS_HOST: "127.0.0.1" }),
    start("services/worker/src/bin/console-workers.ts", { ...E2E_GENERATOR_SECRETS, AGENT_RUNTIME: "fake" }),
  ];
  return () => {
    for (const child of children) child.kill("SIGTERM");
  };
}

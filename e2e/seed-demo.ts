import { execFileSync, spawn, type ChildProcess } from "node:child_process";

export const E2E_MOCKS_PORT = process.env["E2E_MOCKS_PORT"] ?? "4733";
export const DEMO_META_ENV = {
  META_GRAPH_BASE_URL: `http://127.0.0.1:${E2E_MOCKS_PORT}/meta/v27.0`,
  META_ACCESS_TOKEN_DEMO_HOME_TEXTILES: "e2e-meta-token",
  META_AD_ACCOUNT_DEMO_HOME_TEXTILES: "act_100000000001",
  META_PAGE_ID_DEMO_HOME_TEXTILES: "400000000001",
};
export const E2E_GENERATOR_SECRETS = { MEDIA_GENERATOR_API_KEY: "e2e-api-key", MEDIA_GENERATOR_TOKEN: "e2e-mcp-token" };
export const E2E_STORE = { APP_ENCRYPTION_KEY: "e2e-only-app-encryption-key" };

function start(script: string, env: NodeJS.ProcessEnv): ChildProcess {
  return spawn("node", [script], { env: { ...process.env, ...env }, stdio: "ignore" });
}

function sealGeneratorSecrets(): void {
  for (const [name, value] of Object.entries(E2E_GENERATOR_SECRETS)) {
    execFileSync("node", ["services/worker/src/bin/secrets.ts", "put", name], {
      env: { CONTACT_KEY_SECRET: "e2e-only-contact-key-secret", ...process.env, ...E2E_STORE },
      input: value,
      stdio: ["pipe", "ignore", "inherit"],
      timeout: 60_000,
    });
  }
}

export default function seedDemo(): (() => void) | undefined {
  if (!process.env["DATABASE_URL"]) return undefined;
  if (process.env["E2E_SEEDED"] !== "1") {
    execFileSync("pnpm", ["--filter", "@citeladder/worker", "db:seed"], { stdio: "ignore", timeout: 180_000 });
  }
  if (!process.env["REDIS_URL"]) return undefined;
  sealGeneratorSecrets();
  const mocks = `http://127.0.0.1:${E2E_MOCKS_PORT}`;
  const children = [
    start("mocks/server/src/main.ts", { MOCKS_PORT: E2E_MOCKS_PORT, MOCKS_HOST: "127.0.0.1" }),
    start("services/worker/src/bin/console-workers.ts", {
      ...E2E_STORE,
      ...DEMO_META_ENV,
      AGENT_RUNTIME: "fake",
      SHOPIFY_API_BASE: `${mocks}/shopify`,
    }),
  ];
  return () => {
    for (const child of children) child.kill("SIGTERM");
  };
}

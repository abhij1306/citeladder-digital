import Anthropic from "@anthropic-ai/sdk";
import type { Logger, PlatformMcpServer } from "@citeladder/core";
import { DEFAULT_MCP_PORT, RUN_TOKEN_SECRET_MIN_BYTES } from "@citeladder/mcp-host";
import { z } from "zod";
import { fakeAdWriterScript } from "./ad-writer.ts";
import {
  createFakeRuntime,
  type FakeScriptSource,
  type FakeSkillScriptSource,
  type FakeWriterScriptSource,
} from "./fake.ts";
import {
  createManagedAgentsRuntime,
  DEFAULT_AGENT_MODEL,
  DEFAULT_MAX_RUN_SECONDS,
  DEFAULT_USD_PER_MILLION_TOKENS_CAP,
} from "./managed.ts";
import { type AgentRuntime, type McpServerName, type ToolBinding } from "./types.ts";

const optionalText = z
  .string()
  .optional()
  .transform((value) => (value === undefined || value.trim() === "" ? undefined : value.trim()));

function blankAsUnset<T extends z.ZodType>(schema: T) {
  return z.preprocess((value) => (typeof value === "string" && value.trim() === "" ? undefined : value), schema);
}

export const runtimeEnvSchema = z.object({
  AGENT_RUNTIME: optionalText.pipe(z.enum(["managed", "sdk", "fake"]).optional()),
  ANTHROPIC_API_KEY: optionalText,
  MCP_RUN_TOKEN_SECRET: z.string().min(RUN_TOKEN_SECRET_MIN_BYTES),
  AGENT_MODEL: optionalText.pipe(z.string().default(DEFAULT_AGENT_MODEL)),
  AGENT_ENVIRONMENT_ID: optionalText,
  AGENT_MAX_RUN_SECONDS: blankAsUnset(z.coerce.number().int().positive().default(DEFAULT_MAX_RUN_SECONDS)),
  AGENT_USD_PER_MILLION_TOKENS_CAP: blankAsUnset(
    z.coerce.number().positive().default(DEFAULT_USD_PER_MILLION_TOKENS_CAP),
  ),
});
export type RuntimeEnv = z.infer<typeof runtimeEnvSchema>;

export type RuntimeChoice = "managed" | "fake";

export function chooseRuntime(env: Pick<RuntimeEnv, "AGENT_RUNTIME" | "ANTHROPIC_API_KEY">): RuntimeChoice {
  const choice = env.AGENT_RUNTIME ?? (env.ANTHROPIC_API_KEY === undefined ? "fake" : "managed");
  if (choice === "sdk") {
    throw new Error("AGENT_RUNTIME=sdk is not built: Managed Agents covers the runtime contract (docs/decisions.md)");
  }
  if (choice === "managed" && env.ANTHROPIC_API_KEY === undefined) {
    throw new Error("AGENT_RUNTIME=managed needs ANTHROPIC_API_KEY");
  }
  return choice;
}

export type CreateRuntimeOptions = {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly logger: Logger;
  readonly fakeScripts: FakeScriptSource;
  readonly fakeSkillScripts?: FakeSkillScriptSource;
  readonly fakeWriterScripts?: FakeWriterScriptSource;
};

export function createRuntime(options: CreateRuntimeOptions): AgentRuntime {
  const env = runtimeEnvSchema.parse(options.env);
  const choice = chooseRuntime(env);
  if (choice === "fake") {
    return createFakeRuntime({
      secret: env.MCP_RUN_TOKEN_SECRET,
      scripts: options.fakeScripts,
      ...(options.fakeSkillScripts === undefined ? {} : { skillScripts: options.fakeSkillScripts }),
      writerScripts: options.fakeWriterScripts ?? fakeAdWriterScript,
    });
  }
  return createManagedAgentsRuntime({
    client: new Anthropic({ apiKey: env.ANTHROPIC_API_KEY ?? null }),
    secret: env.MCP_RUN_TOKEN_SECRET,
    logger: options.logger,
    model: env.AGENT_MODEL,
    maxRunSeconds: env.AGENT_MAX_RUN_SECONDS,
    usdPerMillionTokensCap: env.AGENT_USD_PER_MILLION_TOKENS_CAP,
    ...(env.AGENT_ENVIRONMENT_ID === undefined ? {} : { environmentId: env.AGENT_ENVIRONMENT_ID }),
  });
}

const optionalPort = blankAsUnset(z.coerce.number().int().positive().optional());

const urlEnvSchema = z.object({
  ACTIONS_MCP_URL: optionalText.pipe(z.url().optional()),
  WAREHOUSE_MCP_URL: optionalText.pipe(z.url().optional()),
  ACTIONS_MCP_PORT: optionalPort,
  WAREHOUSE_MCP_PORT: optionalPort,
  HEALTH_PORT: optionalPort,
  MOCKS_BASE_URL: optionalText.pipe(z.url().default("http://localhost:4010")),
  PLATFORM_MCP_URL: optionalText.pipe(z.url().optional()),
  NODE_ENV: optionalText,
  GOOGLE_ADS_MCP_URL: optionalText.pipe(z.url().optional()),
  META_ADS_MCP_URL: optionalText.pipe(z.url().optional()),
  GA4_MCP_URL: optionalText.pipe(z.url().optional()),
  CITELADDER_MCP_URL: optionalText.pipe(z.url().optional()),
});

function withTrailingSlash(url: string): string {
  return url.endsWith("/") ? url : `${url}/`;
}

export function mcpServerUrls(rawEnv: Readonly<Record<string, string | undefined>>): Record<McpServerName, string> {
  const env = urlEnvSchema.parse(rawEnv);
  const gateway = env.PLATFORM_MCP_URL;
  const overrides = [env.GOOGLE_ADS_MCP_URL, env.META_ADS_MCP_URL, env.GA4_MCP_URL, env.CITELADDER_MCP_URL];
  if (env.NODE_ENV === "production" && overrides.some((url) => url !== undefined)) {
    throw new Error(
      "GOOGLE_ADS_MCP_URL, META_ADS_MCP_URL, GA4_MCP_URL and CITELADDER_MCP_URL are dev only: production reads platforms through PLATFORM_MCP_URL",
    );
  }
  const platform = (path: PlatformMcpServer) => {
    if (gateway !== undefined) return new URL(`${path}/mcp`, withTrailingSlash(gateway)).href;
    if (env.NODE_ENV === "production") {
      throw new Error("PLATFORM_MCP_URL is not set: production never falls back to the mock platform servers");
    }
    return new URL(`mcp/${path}`, withTrailingSlash(env.MOCKS_BASE_URL)).href;
  };
  return {
    actions:
      env.ACTIONS_MCP_URL ?? `http://localhost:${env.ACTIONS_MCP_PORT ?? env.HEALTH_PORT ?? DEFAULT_MCP_PORT}/mcp`,
    warehouse:
      env.WAREHOUSE_MCP_URL ?? `http://localhost:${env.WAREHOUSE_MCP_PORT ?? env.HEALTH_PORT ?? DEFAULT_MCP_PORT}/mcp`,
    google_ads: env.GOOGLE_ADS_MCP_URL ?? platform("google-ads"),
    meta_ads: env.META_ADS_MCP_URL ?? platform("meta-ads"),
    ga4: env.GA4_MCP_URL ?? platform("ga4"),
    citeladder: env.CITELADDER_MCP_URL ?? platform("citeladder"),
  };
}

export function bindTools(servers: readonly McpServerName[], urls: Record<McpServerName, string>): ToolBinding[] {
  return [...new Set(servers)].map((server) => ({ server, url: urls[server] }));
}

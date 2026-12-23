import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { CLIENT_SLUG_PATTERN } from "../packages/core/src/domain.ts";
import { DEFAULT_WEBHOOK_GATE_PORT } from "../services/worker/src/config.ts";
import {
  CLIENT_SETTING_PREFIXES,
  isStoredSecretName,
  STORED_SECRET_OWNERS,
} from "../services/worker/src/secret-env.ts";

const root = join(import.meta.dirname, "..");
const coreServices = ["postgres", "redis", "engine-db", "migrate", "caddy", "uptime-kuma"];
const appServices = ["console", "worker", "actions-mcp", "warehouse-mcp", "platform-mcp"];

const serviceSchema = z.object({
  image: z.string(),
  restart: z.string().optional(),
  profiles: z.array(z.string()).optional(),
  healthcheck: z.object({ test: z.array(z.string()) }).optional(),
  ports: z.array(z.object({ host_ip: z.string().optional(), target: z.number().optional() })).optional(),
  stop_grace_period: z.string().optional(),
  build: z
    .object({ dockerfile: z.string(), target: z.string(), args: z.record(z.string(), z.string()).optional() })
    .optional(),
  environment: z.record(z.string(), z.string().nullable()).optional(),
});
const composeSchema = z.object({
  services: z.record(z.string(), serviceSchema),
  secrets: z.record(z.string(), z.object({ file: z.string() })).optional(),
});
const packageSchema = z.object({ name: z.string(), scripts: z.record(z.string(), z.string()).optional() });

const appSources = { console: "apps/console", worker: "services/worker" } as const;
const appDirs = {
  ...appSources,
  "actions-mcp": "services/actions-mcp",
  "warehouse-mcp": "services/warehouse-mcp",
  "platform-mcp": "services/platform-mcp",
} as const;
const settingsReaders = new Set(["worker", "platform-mcp"]);
const ENGINE_URL_READ = /env(?:\[\s*["'`]|\.)([A-Z0-9]+)_BASE_URL\b/g;
const ADAPTER_IMPORT = /@citeladder\/adapters\/([a-z0-9-]+)/g;
const PACKAGE_IMPORT = /@citeladder\/((?:adapters\/)?[a-z0-9-]+)/g;
const ENV_READS = [
  /\benv(?:\[\s*["'`]|\.)([A-Z][A-Z0-9_]*)/g,
  /`([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*_)\$\{/g,
  /^\s*([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+):\s*z\./gm,
];
const unsetInProduction = new Map<string, string>([
  ["HEALTH_PORT", "the images listen on the default port 8080"],
  ["ACTIONS_MCP_HOST", "listens on the default host"],
  ["WAREHOUSE_MCP_HOST", "listens on the default host"],
  ["ACTIONS_MCP_PORT", "falls back to HEALTH_PORT; the worker reads it only when ACTIONS_MCP_URL is unset"],
  ["WAREHOUSE_MCP_PORT", "falls back to HEALTH_PORT; the worker reads it only when WAREHOUSE_MCP_URL is unset"],
  ["MOCKS_PORT", "local scenario runs only"],
  ["MOCKS_BASE_URL", "dev only: production refuses the mock platform servers and reads PLATFORM_MCP_URL"],
  ["MEASUREMENT_QUERIES_DIR", "defaults to the queries shipped in the image"],
  ["WAREHOUSE_ROW_CAP", "has a default"],
  ["WAREHOUSE_TIMEOUT_MS", "has a default"],
  ["SEED_ADMIN_EMAIL", "pnpm db:seed only"],
  ["SEED_ADMIN_NAME", "pnpm db:seed only"],
  ["TEST_DATABASE_URL", "tests only"],
  ["INR_PER_USD", "defaults to 90; only skill cost reads it"],
  ["CONSOLE_ADMIN_EMAIL", "read by db:migrate, which runs in the migrate service"],
  ["WAREHOUSE_READER_PASSWORD", "read by db:migrate, which runs in the migrate service"],
  ["console:APP_ENCRYPTION_KEY", "read by sealing-key.ts, which install.sh and upgrade.sh run in the migrate image"],
  [
    "actions-mcp:APP_ENCRYPTION_KEY",
    "read by sealing-key.ts, which install.sh and upgrade.sh run in the migrate image",
  ],
  [
    "warehouse-mcp:APP_ENCRYPTION_KEY",
    "read by sealing-key.ts, which install.sh and upgrade.sh run in the migrate image",
  ],
  ["worker:WEBHOOK_GATE_PORT", "defaults to the port the Caddy flows site sends /webhook/* to"],
  ["console:META_GRAPH_BASE_URL", "the Console imports only manualSource from competitor-ads"],
  ["console:META_AD_LIBRARY_COUNTRIES", "the Console imports only manualSource from competitor-ads"],
  ["console:SEARCHAPI_ENABLED", "the Console imports only manualSource from competitor-ads"],
  ["console:SEARCHAPI_API_BASE", "the Console imports only manualSource from competitor-ads"],
  ["console:SEARCHAPI_COUNTRY", "the Console imports only manualSource from competitor-ads"],
  ["console:INGEST_MODE", "the Console uses only the HTTP retry helpers of ingest, through the adapter kit"],
  ["console:AIRBYTE_API_BASE", "the Console uses only the HTTP retry helpers of ingest, through the adapter kit"],
  ["console:AIRBYTE_CLIENT_ID", "the Console uses only the HTTP retry helpers of ingest, through the adapter kit"],
  ["console:AIRBYTE_CLIENT_SECRET", "the Console uses only the HTTP retry helpers of ingest, through the adapter kit"],
  ["console:AIRBYTE_CONNECTIONS", "the Console uses only the HTTP retry helpers of ingest, through the adapter kit"],
  ["PLATFORM_MCP_HOST", "listens on the default host"],
  ["PLATFORM_MCP_PORT", "falls back to HEALTH_PORT"],
  ["platform-mcp:INGEST_MODE", "the gateway uses only the HTTP retry helpers of ingest, through the adapter kit"],
  ["platform-mcp:AIRBYTE_API_BASE", "the gateway uses only the HTTP retry helpers of ingest, through the adapter kit"],
  ["platform-mcp:AIRBYTE_CLIENT_ID", "the gateway uses only the HTTP retry helpers of ingest, through the adapter kit"],
  [
    "platform-mcp:AIRBYTE_CLIENT_SECRET",
    "the gateway uses only the HTTP retry helpers of ingest, through the adapter kit",
  ],
  [
    "platform-mcp:AIRBYTE_CONNECTIONS",
    "the gateway uses only the HTTP retry helpers of ingest, through the adapter kit",
  ],
]);

function sourceFiles(dir: string): string[] {
  return readdirSync(join(root, dir), { recursive: true, encoding: "utf8" })
    .filter((file) => /\.tsx?$/.test(file) && !file.includes("node_modules") && !/\.test\.tsx?$/.test(file))
    .map((file) => join(dir, file));
}

function matches(files: readonly string[], pattern: RegExp): Set<string> {
  return new Set(
    files.flatMap((file) => [...readFileSync(join(root, file), "utf8").matchAll(pattern)].map((m) => m[1] ?? "")),
  );
}

function packagesImported(files: readonly string[], seen: Set<string>): string[] {
  const dirs = [...matches(files, PACKAGE_IMPORT)]
    .map((name) => join("packages", name))
    .filter((dir) => !seen.has(dir) && existsSync(join(root, dir)));
  for (const dir of dirs) seen.add(dir);
  return dirs;
}

function envNamesRead(appDir: string): Set<string> {
  const appFiles = sourceFiles(appDir);
  const seen = new Set<string>();
  let files = appFiles;
  let next = packagesImported(appFiles, seen);
  while (next.length > 0) {
    const packageFiles = next.flatMap((dir) => sourceFiles(dir));
    files = [...files, ...packageFiles];
    next = packagesImported(packageFiles, seen);
  }
  return new Set(ENV_READS.flatMap((pattern) => [...matches(files, pattern)]));
}

function engineUrlsRead(appDir: string): Set<string> {
  const appFiles = sourceFiles(appDir);
  const adapters = [...matches(appFiles, ADAPTER_IMPORT)].filter((name) =>
    existsSync(join(root, "packages/adapters", name)),
  );
  return matches(
    [...appFiles, ...adapters.flatMap((name) => sourceFiles(join("packages/adapters", name)))],
    ENGINE_URL_READ,
  );
}

const dockerAvailable = spawnSync("docker", ["compose", "version"]).status === 0;

function run(command: string, args: readonly string[], env: Record<string, string> = {}) {
  return spawnSync(command, args, { cwd: root, encoding: "utf8", env: { ...process.env, ...env } });
}

function appsCompose(profiles: string, env: Record<string, string> = {}) {
  const result = run(
    "docker",
    [
      "compose",
      "--env-file",
      "deploy/versions.env",
      "--env-file",
      "deploy/test/apps.ci.env",
      "-f",
      "deploy/compose.apps.yaml",
      "config",
      "--format",
      "json",
    ],
    { COMPOSE_PROFILES: profiles, EXTRA_CA_FILE: "", CLIENT_SETTINGS_FILE: "", ...env },
  );
  if (result.status !== 0) throw new Error(result.stderr);
  return composeSchema.parse(JSON.parse(result.stdout));
}

function appsConfig(profiles: string) {
  return appsCompose(profiles).services;
}

function pinnedImages(): Set<string> {
  return new Set(
    readFileSync(join(root, "deploy/versions.env"), "utf8")
      .split("\n")
      .filter((line) => /^[A-Z0-9_]+_IMAGE=/.test(line))
      .map((line) => line.slice(line.indexOf("=") + 1)),
  );
}

function bash(script: string) {
  const result = run("bash", ["-c", `set -euo pipefail; source deploy/lib/common.sh; ${script}`]);
  if (result.status !== 0) throw new Error(result.stderr);
  return result.stdout;
}

function bashWithStderr(script: string) {
  return bash(`{ ${script}; } 2>&1`);
}

describe.skipIf(!dockerAvailable)("production compose", () => {
  const all = () => Object.entries(appsConfig("*"));

  it("starts only the core services without profiles", () => {
    expect(Object.keys(appsConfig("")).sort()).toEqual([...coreServices].sort());
  });

  it("uses pinned images or CiteLadder images tagged with the app version", () => {
    const pinned = pinnedImages();
    for (const [name, service] of all()) {
      if (service.build === undefined) expect(pinned.has(service.image), name).toBe(true);
      else expect(service.image, name).toMatch(/^citeladder\/[a-z-]+:ci$/);
    }
  });

  it("gives every long-running service a healthcheck and restart policy", () => {
    const longRunning = all().filter(([, service]) => service.restart !== "no");
    expect(longRunning.length).toBeGreaterThan(15);
    for (const [name, service] of longRunning) {
      expect(service.restart, name).toBe("unless-stopped");
      expect(service.healthcheck?.test.length, name).toBeGreaterThan(0);
    }
  });

  it("publishes ports on localhost only", () => {
    for (const [name, service] of all()) {
      for (const port of service.ports ?? []) expect(port.host_ip, name).toBe("127.0.0.1");
    }
  });

  it("builds every app from the shared Dockerfile with a package that matches its directory", () => {
    const built = all().filter(([, service]) => service.build !== undefined);
    expect(built.map(([name]) => name).sort()).toEqual([...appServices, "migrate"].sort());
    for (const [name, service] of built) {
      expect(service.build?.dockerfile, name).toBe("deploy/docker/node-app.Dockerfile");
      expect(service.build?.target, name).toBe(name === "console" ? "console" : "service");
      const dir = service.build?.args?.PACKAGE_DIR ?? "";
      const manifest = join(root, dir, "package.json");
      if (!existsSync(manifest)) continue;
      const pkg = packageSchema.parse(JSON.parse(readFileSync(manifest, "utf8")));
      expect(pkg.name, name).toBe(service.build?.args?.PACKAGE);
    }
  });

  it("stops the worker with time for a running refresh, and signals its process directly", () => {
    expect(appsConfig("worker").worker?.stop_grace_period).toBe("5m0s");
    const serviceStage = readFileSync(join(root, "deploy/docker/node-app.Dockerfile"), "utf8").split(
      "FROM runtime AS service\n",
    )[1];
    expect(serviceStage).toBe('CMD ["node", "src/main.ts"]\n');
    for (const app of appServices.filter((name) => name !== "console")) {
      expect(existsSync(join(root, "services", app, "src/main.ts")), app).toBe(true);
    }
  });

  it("gives each secret only to the services that use it", () => {
    const holders = (name: string) =>
      all()
        .filter(([, service]) => service.environment?.[name] !== undefined)
        .map(([service]) => service)
        .sort();
    expect(holders("MCP_RUN_TOKEN_SECRET")).toEqual(["actions-mcp", "platform-mcp", "warehouse-mcp", "worker"]);
    expect(holders("ANTHROPIC_API_KEY")).toEqual(["worker"]);
    expect(holders("APP_ENCRYPTION_KEY")).toEqual(["platform-mcp", "worker"]);
    expect(holders("SECRETS_PUBLIC_KEY")).toEqual(["console"]);
    expect(holders("CONTACT_KEY_SECRET")).toEqual(["worker"]);
    expect(holders("CREATOR_CONTACT_KEY")).toEqual(["console"]);
    expect(holders("BACKUP_S3_SECRET_ACCESS_KEY")).toEqual([]);
    expect(holders("ASSET_S3_SECRET_ACCESS_KEY")).toEqual(["console", "worker"]);
    expect(holders("WAREHOUSE_READER_PASSWORD")).toEqual(["migrate"]);
    const tokenNames = all().flatMap(([service, value]) =>
      Object.keys(value.environment ?? {})
        .filter((name) => /^(MEDIA_GENERATOR|SHOPIFY)_/.test(name))
        .map((name) => `${service}:${name}`),
    );
    expect(tokenNames).toEqual([]);
  });

  it("reads build secrets from inside the repository unless a CA bundle is given", () => {
    const secrets = appsCompose("*").secrets ?? {};
    expect(Object.keys(secrets)).toEqual(["extra_ca"]);
    for (const secret of Object.values(secrets)) {
      expect(relative(root, secret.file)).toBe("deploy/docker/no-extra-ca.crt");
      expect(readFileSync(secret.file, "utf8")).toBe("");
    }
    expect(appsCompose("*", { EXTRA_CA_FILE: "/etc/ssl/certs/proxy.pem" }).secrets?.extra_ca?.file).toBe(
      "/etc/ssl/certs/proxy.pem",
    );
  });

  it("starts Postiz from the database tool in its image instead of downloading it from npm", () => {
    const minutes = Number(appsConfig("*")["postiz"]?.environment?.["NPM_CONFIG_DLX_CACHE_MAX_AGE"]);
    expect(minutes / (60 * 24 * 365)).toBeGreaterThanOrEqual(10);
  });

  it("connects every engine, Temporal included, to its own database with its own role", () => {
    const services = Object.fromEntries(all());
    const env = (service: string, key: string) => services[service]?.environment?.[key] ?? "";
    expect(env("listmonk", "LISTMONK_db__user")).toBe("listmonk");
    expect(env("n8n", "DB_POSTGRESDB_USER")).toBe("n8n");
    expect(env("chatwoot", "POSTGRES_USERNAME")).toBe("chatwoot");
    expect(env("metabase", "MB_DB_USER")).toBe("metabase");
    expect(env("twenty", "PG_DATABASE_URL")).toMatch(/^postgres:\/\/twenty:ci-only-twenty-db@postgres:5432\/twenty$/);
    expect(env("postiz", "DATABASE_URL")).toMatch(/^postgresql:\/\/postiz:ci-only-postiz-db@postgres:5432\/postiz$/);
    expect(env("temporal", "POSTGRES_USER")).toBe("temporal");
    expect(env("temporal", "POSTGRES_PWD")).toBe("ci-only-temporal-db");
    expect(env("temporal", "SKIP_DB_CREATE")).toBe("true");
    expect(env("engine-db", "ENGINE_DATABASES").split(" ")).toContain("temporal");
    for (const name of ["listmonk", "n8n", "twenty", "chatwoot", "postiz", "metabase", "temporal"]) {
      expect(env("engine-db", `ENGINE_DB_PASSWORD_${name.toUpperCase()}`), name).toBe(`ci-only-${name}-db`);
    }
    const postgresUsers = all().filter(([, service]) =>
      Object.entries(service.environment ?? {}).some(
        ([key, value]) =>
          /^postgres(ql)?:\/\/postgres:/.test(value ?? "") || (/USER(NAME)?$/.test(key) && value === "postgres"),
      ),
    );
    expect(postgresUsers.map(([name]) => name).sort()).toEqual([
      "actions-mcp",
      "console",
      "engine-db",
      "migrate",
      "platform-mcp",
      "postgres",
      "warehouse-mcp",
      "worker",
    ]);
  });

  it.each(Object.entries(appSources))(
    "points every engine base URL %s reads at the engine's compose service and port",
    (app, dir) => {
      const services = appsConfig("*");
      const environment = services[app]?.environment ?? {};
      const engines = [...engineUrlsRead(dir)].filter((name) => services[name.toLowerCase()] !== undefined);
      expect(engines.length, app).toBeGreaterThan(0);
      for (const name of engines) {
        const value = environment[`${name}_BASE_URL`];
        expect(value, `${app} ${name}_BASE_URL`).toEqual(expect.stringMatching(/^http:\/\//));
        const url = new URL(value ?? "");
        const service = name.toLowerCase();
        expect(url.hostname, `${app} ${name}_BASE_URL`).toBe(service);
        const targets = (services[service]?.ports ?? []).map((port) => String(port.target));
        expect(targets, `${app} ${name}_BASE_URL`).toContain(url.port);
      }
    },
  );

  it("sends public flow webhooks through the worker's HMAC gate and everything else on flows to n8n", () => {
    const caddy = readFileSync(join(root, "deploy/caddy/Caddyfile"), "utf8");
    const flows = /http:\/\/flows\.\{\$BASE_DOMAIN\} \{([\s\S]*?)\n\}/.exec(caddy)?.[1] ?? "";
    expect(flows).toMatch(
      new RegExp(String.raw`handle /webhook/\* \{\s*import upstream worker:${DEFAULT_WEBHOOK_GATE_PORT}\s*\}`),
    );
    expect(flows.match(/n8n:5678/g)).toHaveLength(1);
    expect(flows).toMatch(/handle \{\s*import upstream n8n:5678\s*\}/);
    expect(appsConfig("worker").worker?.environment?.["N8N_BASE_URL"]).toBe("http://n8n:5678");
  });

  it("passes the install's public engine links to the Console, blank for engines not installed", () => {
    const environment = appsConfig("console").console?.environment ?? {};
    expect(environment["LISTMONK_PUBLIC_URL"]).toBe("https://mail.citeladder.test");
    expect(environment["N8N_PUBLIC_URL"]).toBe("https://flows.citeladder.test");
    expect(environment["POSTIZ_PUBLIC_URL"]).toBe("");
  });

  it("loads the per-client settings file into the worker and the platform gateway only", () => {
    const work = mkdtempSync(join(tmpdir(), "clfix2-"));
    const file = join(work, "client-settings.env");
    const prefixes = clientSettingPrefixes();
    writeFileSync(file, prefixes.map((prefix) => `${prefix}_DEMO_HOME_TEXTILES='{"x":"${prefix}"}'\n`).join(""));
    try {
      const services = appsCompose("*", { CLIENT_SETTINGS_FILE: file }).services;
      for (const prefix of prefixes) {
        const name = `${prefix}_DEMO_HOME_TEXTILES`;
        expect(services["worker"]?.environment?.[name], name).toBe(`{"x":"${prefix}"}`);
        expect(services["platform-mcp"]?.environment?.[name], name).toBe(`{"x":"${prefix}"}`);
        expect(services["console"]?.environment?.[name], name).toBeUndefined();
      }
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });

  it.each(Object.entries(appDirs))("passes or covers every variable %s reads", (app, dir) => {
    const environment = appsConfig("*")[app]?.environment ?? {};
    const settings = new Set(clientSettingPrefixes().map((prefix) => `${prefix}_`));
    const uncovered = [...envNamesRead(dir)].filter((name) => {
      const perClient = name.endsWith("_");
      if (isStoredSecretName(perClient ? `${name}ACME` : name)) {
        return Object.keys(environment).some((key) => (perClient ? key.startsWith(name) : key === name));
      }
      if (perClient) return !(settingsReaders.has(app) && settings.has(name));
      return (
        environment[name] === undefined && !unsetInProduction.has(name) && !unsetInProduction.has(`${app}:${name}`)
      );
    });
    expect(uncovered, app).toEqual([]);
  });

  it("gives each app profile to exactly its own service", () => {
    for (const app of appServices) {
      const services = Object.keys(appsConfig(app));
      expect(services.sort()).toEqual([...coreServices, app].sort());
    }
  });
});

function clientSettingPrefixes(): string[] {
  return bash(`printf '%s' "$CITELADDER_CLIENT_SETTING_PREFIXES"`).split("|");
}

describe("deploy/lib/common.sh", () => {
  const work = mkdtempSync(join(tmpdir(), "clpr24-"));
  afterAll(() => rmSync(work, { recursive: true, force: true }));

  it("enables an app profile only when its package exists", () => {
    const profiles = bash(`app_profiles "${root}"`).trim().split("\n");
    expect(profiles).toContain("console");
    for (const profile of profiles) {
      const dir = profile === "console" ? "apps/console" : `services/${profile}`;
      expect(existsSync(join(root, dir, "package.json")), profile).toBe(true);
    }
  });

  it("links the Console only to the engines that are installed", () => {
    const file = join(work, "links.env");
    writeFileSync(file, "BASE_DOMAIN=example.test\nENGINES=mail,crm\n", { mode: 0o600 });
    bash(`engine_links "${file}"`);
    const lines = readFileSync(file, "utf8");
    expect(lines).toContain("LISTMONK_PUBLIC_URL='https://mail.example.test'");
    expect(lines).toMatch(/^N8N_PUBLIC_URL=''$/m);
    expect(lines).toMatch(/^POSTIZ_PUBLIC_URL=''$/m);
  });

  it("joins app, engine and tunnel profiles", () => {
    expect(bash(`compose_profiles "${work}" mail,flows true`)).toBe("mail,flows,tunnel");
    expect(bash(`compose_profiles "${work}" "" false`)).toBe("");
  });

  it("sets env values idempotently with mode 600", () => {
    const file = join(work, "env");
    bash(`env_set "${file}" A 1; env_set "${file}" B 'x=$y #z'; env_set "${file}" A 2; env_set "${file}" A 2`);
    expect(readFileSync(file, "utf8")).toBe("A='2'\nB='x=$y #z'\n");
    expect(bash(`env_get "${file}" B`).trim()).toBe("x=$y #z");
    expect(bash(`stat -c %a "${file}"`).trim()).toBe("600");
  });

  it("rejects quotes and backslashes", () => {
    const file = join(work, "rejects.env");
    expect(() => bash(`env_set "${file}" X "it's"`)).toThrow(/without quotes/);
    expect(() => bash(`env_set "${file}" X 'a\\b'`)).toThrow(/without quotes/);
  });

  it.skipIf(!dockerAvailable)("keeps values literal for docker compose", () => {
    const env = join(work, "compose.env");
    const compose = join(work, "compose.yaml");
    writeFileSync(compose, "services:\n  x:\n    image: busybox\n    environment:\n      P: ${SMTP_PASSWORD}\n");
    bash(`env_set "${env}" SMTP_PASSWORD 'pa$sw0rd #1'`);
    const result = run("docker", ["compose", "--env-file", env, "-f", compose, "config", "--format", "json"]);
    expect(result.stderr).toBe("");
    const parsed = z
      .object({ services: z.object({ x: z.object({ environment: z.object({ P: z.string() }) }) }) })
      .parse(JSON.parse(result.stdout));
    expect(parsed.services.x.environment.P.replaceAll("$$", "$")).toBe("pa$sw0rd #1");
  });

  it.each(["/", "/opt", "/home", "/home/alice", "/root", "/usr/local/x", "/etc/citeladder", "/tmp", "/var/lib/docker"])(
    "refuses %s as a purgeable install directory",
    (dir) => {
      expect(() => bash(`HOME=/home/alice dedicated_dir "${dir}"`)).toThrow();
    },
  );

  it("refuses the home directory and its ancestors but accepts dedicated directories", () => {
    expect(() => bash(`HOME=/srv/team/me dedicated_dir /srv/team`)).toThrow();
    expect(() => bash(`HOME=/srv/team/me dedicated_dir /srv/team/me`)).toThrow();
    for (const dir of ["/opt/citeladder-digital", "/home/alice/citeladder", "/tmp/clinstall.x/opt"]) {
      expect(() => bash(`HOME=/home/alice dedicated_dir "${dir}"`), dir).not.toThrow();
    }
  });

  it("copies only the per-client settings, never tokens, to the worker's settings file", () => {
    const env = join(work, "clients.env");
    const out = join(work, "client-settings.env");
    writeFileSync(
      env,
      [
        "POSTGRES_PASSWORD='secret'",
        "META_ACCESS_TOKEN_ACME='token'",
        "META_AD_ACCOUNT_ACME='act_1'",
        "META_PAGE_ID_DEMO_HOME_TEXTILES='42'",
        `N8N_FLOW_SETTINGS_ACME='{"window":"10-20"}'`,
        `N8N_FLOW_CREDENTIALS_ACME='{"shopify":"1"}'`,
        "CHATWOOT_ACCOUNT_ID_ACME=7",
        "CHATWOOT_API_TOKEN='token'",
        "",
      ].join("\n"),
    );
    bash(`client_settings "${env}" "${out}"; client_settings "${env}" "${out}"`);
    expect(readFileSync(out, "utf8").trim().split("\n")).toEqual([
      "META_AD_ACCOUNT_ACME='act_1'",
      "META_PAGE_ID_DEMO_HOME_TEXTILES='42'",
      `N8N_FLOW_SETTINGS_ACME='{"window":"10-20"}'`,
      `N8N_FLOW_CREDENTIALS_ACME='{"shopify":"1"}'`,
      "CHATWOOT_ACCOUNT_ID_ACME=7",
    ]);
    expect(bash(`stat -c %a "${out}"`).trim()).toBe("600");
    expect(clientSettingPrefixes()).toEqual([...CLIENT_SETTING_PREFIXES]);
    for (const prefix of clientSettingPrefixes()) {
      expect(isStoredSecretName(`${prefix}_ACME`), prefix).toBe(false);
      expect(isStoredSecretName(`${prefix}_TOKEN_STORE`), prefix).toBe(false);
    }
  });

  it("imports every stored token owner from .env except the media generator, which only its CLI seals", () => {
    expect(bash(`printf '%s' "$CITELADDER_TOKEN_PREFIXES"`).split("|").sort()).toEqual(
      STORED_SECRET_OWNERS.filter((owner) => owner !== "MEDIA").sort(),
    );
    const fake = join(work, "fake-root");
    const piped = join(work, "piped.txt");
    mkdirSync(join(fake, "deploy"), { recursive: true });
    writeFileSync(
      join(fake, "deploy/apps.sh"),
      `if [[ "$1" == exec ]]; then cat >"${piped}"; echo "MEDIA_GENERATOR_API_KEY created"; fi\n`,
    );
    const env = join(work, "tokens.env");
    writeFileSync(
      env,
      "COMPOSE_PROFILES='console,worker'\nPOSTGRES_PASSWORD='secret'\nMEDIA_GENERATOR_API_KEY='key'\nTWENTY_API_KEY_ACME='t'\n",
    );
    const output = bashWithStderr(`store_platform_tokens "${fake}" "${env}"`);
    expect(readFileSync(piped, "utf8")).toBe("TWENTY_API_KEY_ACME='t'\n");
    expect(output).toMatch(/MEDIA_GENERATOR_\* in .* is not sealed/);
  });

  it("rejects unknown engine profiles", () => {
    expect(() => bash("validate_engines mail,nope")).toThrow(/unknown engine profile: nope/);
    expect(() => bash("validate_engines mail,bi")).not.toThrow();
  });
});

describe("deploy scripts", () => {
  it.each(["install.sh", "upgrade.sh", "uninstall.sh", "apps.sh"])("%s prints usage", (script) => {
    const result = run("bash", [`deploy/${script}`, "--help"]);
    expect(result.status).toBe(0);
    expect(result.stdout).toMatch(/^Usage: /);
  });

  it.each(["install.sh", "upgrade.sh", "uninstall.sh"])("%s rejects unknown arguments", (script) => {
    expect(run("bash", [`deploy/${script}`, "--nope"]).status).toBe(2);
  });

  it("accepts the same client ids in the engine bootstrap as the Console", () => {
    const source = readFileSync(join(root, "deploy/engines/bootstrap.sh"), "utf8");
    expect(/^client_pattern='([^']+)'$/m.exec(source)?.[1]).toBe(CLIENT_SLUG_PATTERN.source);
  });

  it.each(["demo-shop", "Demo", "a", "x".repeat(33)])("refuses the client id %s before calling any engine", (slug) => {
    const result = run("bash", ["deploy/engines/bootstrap.sh", "bi", "--client", slug, "--env-file", "/dev/null"]);
    expect(result.status).toBe(2);
    expect(result.stderr).toMatch(/invalid client slug/);
  });

  it("lets demo_home_textiles through to the engine calls", () => {
    const work = mkdtempSync(join(tmpdir(), "clfix2-"));
    try {
      const result = run(
        "bash",
        ["deploy/engines/bootstrap.sh", "bi", "--client", "demo_home_textiles", "--env-file", join(work, ".env")],
        { METABASE_BASE_URL: "http://127.0.0.1:9" },
      );
      expect(result.status).not.toBe(0);
      expect(result.status).not.toBe(2);
      expect(result.stderr).not.toMatch(/invalid client slug/);
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });
});

import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { z } from "zod";

const root = join(import.meta.dirname, "..");
const work = mkdtempSync(join(tmpdir(), "clpr25-"));
afterAll(() => rmSync(work, { recursive: true, force: true }));

function run(script: string, args: readonly string[], env: Record<string, string> = {}) {
  return spawnSync("bash", [join(root, "deploy", script), ...args], {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, ...env },
  });
}

function installDir(name: string, settings: Readonly<Record<string, string>>): string {
  const dir = join(work, name);
  spawnSync("mkdir", ["-p", dir]);
  const lines = Object.entries(settings).map(([key, value]) => `${key}='${value}'`);
  writeFileSync(join(dir, ".env"), `${lines.join("\n")}\n`, { mode: 0o600 });
  return dir;
}

const planSchema = z.object({
  slackWebhookUrl: z.string().nullable(),
  monitors: z.array(z.object({ name: z.string(), url: z.string(), host: z.string().optional() })),
});

describe("ops scripts", () => {
  it.each([
    "airbyte/install-airbyte.sh",
    "backup/backup.sh",
    "backup/restore-test.sh",
    "backup/install-timer.sh",
    "monitoring/provision.sh",
  ])("%s prints usage and rejects unknown arguments", (script) => {
    const help = run(script, ["--help"]);
    expect(help.status).toBe(0);
    expect(help.stdout).toMatch(/^Usage: /);
    expect(run(script, ["--nope"]).status).toBe(2);
  });

  it("plans the pinned, checksum-verified abctl and a low-resource Airbyte without changing anything", () => {
    const dir = installDir("airbyte", { BASE_DOMAIN: "citeladder.test" });
    const result = run("airbyte/install-airbyte.sh", [
      "--dry-run",
      "--non-interactive",
      "--low-resource",
      "--dir",
      dir,
    ]);
    expect(result.status, result.stderr).toBe(0);
    const versions = readFileSync(join(root, "deploy/versions.env"), "utf8");
    const version = /^ABCTL_VERSION=(v\d+\.\d+\.\d+)$/m.exec(versions)?.[1] ?? "missing";
    expect(result.stdout).toContain(`/releases/download/${version}/abctl-${version}-linux-`);
    expect(result.stdout).toMatch(/verify sha256 [0-9a-f]{64} /);
    expect(result.stdout).toContain("+ abctl local install --port 8000 --low-resource-mode");
    expect(result.stdout).toContain("airbyte_loader");
    expect(readFileSync(join(dir, ".env"), "utf8")).toBe("BASE_DOMAIN='citeladder.test'\n");
  });

  it("plans one Uptime Kuma monitor per enabled site plus the worker heartbeat", () => {
    const dir = installDir("kuma", {
      BASE_DOMAIN: "m.example.com",
      COMPOSE_PROFILES: "console,worker,mail,crm,tunnel",
      ENGINES: "mail,crm",
      SLACK_WEBHOOK_URL: "https://hooks.slack.test/services/x",
    });
    const result = run("monitoring/provision.sh", ["--plan", "--dir", dir]);
    expect(result.status, result.stderr).toBe(0);
    const plan = planSchema.parse(JSON.parse(result.stdout));
    expect(plan.slackWebhookUrl).toBe("https://hooks.slack.test/services/x");
    expect(plan.monitors.map((monitor) => [monitor.name, monitor.url, monitor.host])).toEqual([
      ["console.m.example.com", "http://caddy/", "console.m.example.com"],
      ["mail.m.example.com", "http://caddy/", "mail.m.example.com"],
      ["crm.m.example.com", "http://caddy/", "crm.m.example.com"],
      ["worker heartbeat", "http://worker:8080/health", undefined],
    ]);
  });

  it("sends no Slack notification when no webhook is set", () => {
    const dir = installDir("kuma-quiet", { BASE_DOMAIN: "m.example.com", COMPOSE_PROFILES: "", ENGINES: "" });
    const plan = planSchema.parse(JSON.parse(run("monitoring/provision.sh", ["--plan", "--dir", dir]).stdout));
    expect(plan).toEqual({ slackWebhookUrl: null, monitors: [] });
  });

  it("writes the backup and restore-test timers idempotently", () => {
    const units = join(work, "units");
    const first = run("backup/install-timer.sh", ["--non-interactive", "--dir", "/opt/cl", "--unit-dir", units]);
    expect(first.status, first.stderr).toBe(0);
    expect(readdirSync(units).sort()).toEqual([
      "citeladder-backup.service",
      "citeladder-backup.timer",
      "citeladder-restore-test.service",
      "citeladder-restore-test.timer",
    ]);
    expect(readFileSync(join(units, "citeladder-restore-test.timer"), "utf8")).toContain(
      "OnCalendar=Sun *-*-* 23:00:00 UTC",
    );
    expect(readFileSync(join(units, "citeladder-backup.service"), "utf8")).toContain(
      `ExecStart=/usr/bin/env bash ${root}/deploy/backup/backup.sh --non-interactive --dir /opt/cl`,
    );
    const again = run("backup/install-timer.sh", ["--non-interactive", "--dir", "/opt/cl", "--unit-dir", units]);
    expect(again.stdout).toBe("");
  });

  it("refuses to back up without an install", () => {
    const result = run("backup/backup.sh", ["--non-interactive", "--dir", join(work, "missing")]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("run deploy/install.sh first");
  });
});

import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";

const root = join(import.meta.dirname, "..");
const engineProfiles = ["mail", "flows", "crm", "wa", "social", "bi"] as const;

const serviceSchema = z.object({
  image: z.string(),
  restart: z.string().optional(),
  profiles: z.array(z.string()),
  healthcheck: z.object({ test: z.array(z.string()) }).optional(),
  ports: z.array(z.object({ host_ip: z.string().optional() })).optional(),
});
const composeSchema = z.object({ services: z.record(z.string(), serviceSchema) });

const dockerAvailable = spawnSync("docker", ["compose", "version"]).status === 0;

function pinnedImages(): Map<string, string> {
  const entries = readFileSync(join(root, "deploy/versions.env"), "utf8")
    .split("\n")
    .filter((line) => /^[A-Z0-9_]+_IMAGE=/.test(line))
    .map((line) => {
      const [name = "", value = ""] = line.split("=", 2);
      return [name, value] as const;
    });
  return new Map(entries);
}

function composeConfig(profiles: readonly string[]) {
  const args = ["compose", "--env-file", "deploy/versions.env", "-f", "deploy/compose.dev.yaml"];
  const result = spawnSync(
    "docker",
    [...args, ...profiles.flatMap((p) => ["--profile", p]), "config", "--format", "json"],
    {
      cwd: root,
      encoding: "utf8",
      env: { ...process.env, COMPOSE_PROFILES: "" },
    },
  );
  if (result.status !== 0) throw new Error(result.stderr);
  return composeSchema.parse(JSON.parse(result.stdout));
}

describe("pinned images", () => {
  it("pins every image to an exact tag and never latest", () => {
    const images = pinnedImages();
    expect(images.size).toBeGreaterThanOrEqual(11);
    for (const [name, image] of images) {
      expect(image, name).toMatch(/^[a-z0-9./-]+:[A-Za-z0-9._-]+$/);
      expect(image, name).not.toMatch(/:latest$|:stable$/);
    }
  });
});

const allServices = () => composeConfig(["core", ...engineProfiles]).services;

describe.skipIf(!dockerAvailable)("dev compose profiles", () => {
  it("uses only images pinned in versions.env", () => {
    const pinned = new Set(pinnedImages().values());
    for (const [name, service] of Object.entries(allServices())) {
      expect(pinned.has(service.image), name).toBe(true);
    }
  });

  it("gives every long-running service a healthcheck and restart policy", () => {
    const longRunning = Object.entries(allServices()).filter(([, s]) => s.restart !== "no");
    expect(longRunning.length).toBeGreaterThan(10);
    for (const [name, service] of longRunning) {
      expect(service.restart, name).toBe("unless-stopped");
      expect(service.healthcheck?.test.length, name).toBeGreaterThan(0);
    }
  });

  it("publishes ports on localhost only", () => {
    for (const [name, service] of Object.entries(allServices())) {
      for (const port of service.ports ?? []) expect(port.host_ip, name).toBe("127.0.0.1");
    }
  });

  it.each(engineProfiles)("starts profile %s on its own with postgres and redis", (profile) => {
    const services = Object.keys(composeConfig([profile]).services);
    expect(services).toEqual(expect.arrayContaining(["postgres", "redis", "engine-db"]));
    expect(services).not.toContain("mocks");
    expect(services.length).toBeGreaterThan(3);
  });
});

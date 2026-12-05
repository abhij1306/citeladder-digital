import { existsSync, readdirSync, readFileSync } from "node:fs";
import { isBuiltin } from "node:module";
import { dirname, join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";

const root = join(import.meta.dirname, "..");
const workspaceDirs = ["apps", "services", "packages", "mocks"];
const productionEntries = [
  "services/worker/src/main.ts",
  "services/worker/src/bin/secrets.ts",
  "services/worker/src/bin/media-generator.ts",
  "services/actions-mcp/src/main.ts",
  "services/warehouse-mcp/src/main.ts",
  "packages/db/src/bin/migrate.ts",
];

const manifestSchema = z.object({
  name: z.string(),
  exports: z.record(z.string(), z.string()).optional(),
  dependencies: z.record(z.string(), z.string()).optional(),
});

type Workspace = { dir: string; name: string; exports: Record<string, string>; dependencies: Set<string> };

const IMPORT_FROM = /^\s*(?:import|export)\s+(type\s+)?[^;'"]*?\bfrom\s+["']([^"']+)["']/gm;
const SIDE_EFFECT_IMPORT = /^\s*import\s+["']([^"']+)["']/gm;
const DYNAMIC_IMPORT = /\bimport\(\s*["']([^"']+)["']\s*\)/g;

function loadWorkspaces(): Workspace[] {
  return workspaceDirs.flatMap((group) =>
    readdirSync(join(root, group))
      .map((name) => join(group, name))
      .filter((dir) => existsSync(join(root, dir, "package.json")))
      .map((dir) => {
        const manifest = manifestSchema.parse(JSON.parse(readFileSync(join(root, dir, "package.json"), "utf8")));
        return {
          dir,
          name: manifest.name,
          exports: manifest.exports ?? {},
          dependencies: new Set(Object.keys(manifest.dependencies ?? {})),
        };
      }),
  );
}

function valueSpecifiers(source: string): string[] {
  const fromImports = [...source.matchAll(IMPORT_FROM)].filter((m) => !m[1]).map((m) => m[2] ?? "");
  const others = [...source.matchAll(SIDE_EFFECT_IMPORT), ...source.matchAll(DYNAMIC_IMPORT)].map((m) => m[1] ?? "");
  return [...fromImports, ...others].filter((specifier) => specifier.length > 0);
}

function packageName(specifier: string): string {
  const parts = specifier.split("/");
  return specifier.startsWith("@") ? parts.slice(0, 2).join("/") : (parts[0] ?? specifier);
}

function owner(workspaces: Workspace[], file: string): Workspace | undefined {
  return workspaces.find((workspace) => file.startsWith(`${workspace.dir}/`));
}

function resolveWorkspaceImport(workspaces: Workspace[], specifier: string): string | undefined {
  const name = packageName(specifier);
  const target = workspaces.find((workspace) => workspace.name === name);
  const subpath = `.${specifier.slice(name.length)}`;
  const entry = target?.exports[subpath];
  return target && entry ? relative(root, resolve(root, target.dir, entry)) : undefined;
}

function missingRuntimeDependencies(): string[] {
  const workspaces = loadWorkspaces();
  const seen = new Set<string>();
  const queue = [...productionEntries];
  const missing = new Set<string>();
  for (let file = queue.shift(); file !== undefined; file = queue.shift()) {
    if (seen.has(file) || !/\.tsx?$/.test(file)) continue;
    seen.add(file);
    const from = owner(workspaces, file);
    for (const specifier of valueSpecifiers(readFileSync(join(root, file), "utf8"))) {
      if (specifier.startsWith(".")) {
        queue.push(relative(root, resolve(root, dirname(file), specifier)));
        continue;
      }
      if (isBuiltin(specifier)) continue;
      const name = packageName(specifier);
      if (from && from.name !== name && !from.dependencies.has(name)) missing.add(`${from.name} -> ${name} (${file})`);
      const next = resolveWorkspaceImport(workspaces, specifier);
      if (next) queue.push(next);
    }
  }
  return [...missing].sort();
}

describe("production images", () => {
  it("list every package their runtime code imports under dependencies, which survive the prod install", () => {
    expect(missingRuntimeDependencies()).toEqual([]);
  });
});

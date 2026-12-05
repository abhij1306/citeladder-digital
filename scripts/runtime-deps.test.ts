import { existsSync, readdirSync, readFileSync } from "node:fs";
import { isBuiltin } from "node:module";
import { dirname, join, relative, resolve } from "node:path";
import ts from "typescript";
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
  "services/platform-mcp/src/main.ts",
  "packages/db/src/bin/migrate.ts",
];

const manifestSchema = z.object({
  name: z.string(),
  exports: z.record(z.string(), z.string()).optional(),
  dependencies: z.record(z.string(), z.string()).optional(),
});

type Workspace = { dir: string; name: string; exports: Record<string, string>; dependencies: Set<string> };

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

function isValueImport(node: ts.Node): node is ts.ImportDeclaration | ts.ExportDeclaration {
  if (ts.isImportDeclaration(node)) return !node.importClause?.isTypeOnly;
  return ts.isExportDeclaration(node) && !node.isTypeOnly && node.moduleSpecifier !== undefined;
}

function dynamicSpecifier(node: ts.Node): string | undefined {
  if (!ts.isCallExpression(node) || node.expression.kind !== ts.SyntaxKind.ImportKeyword) return undefined;
  const [argument] = node.arguments;
  return argument && ts.isStringLiteralLike(argument) ? argument.text : `<non-literal ${argument?.getText() ?? ""}>`;
}

function valueSpecifiers(file: string, source: string): string[] {
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    if (isValueImport(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      found.push(node.moduleSpecifier.text);
    }
    const dynamic = dynamicSpecifier(node);
    if (dynamic !== undefined) found.push(dynamic);
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true));
  return found;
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

function walkProductionImports(): { readonly missing: string[]; readonly reached: string[] } {
  const workspaces = loadWorkspaces();
  const seen = new Set<string>();
  const queue = productionEntries.map((file) => ({ file, importer: owner(workspaces, file) }));
  const missing = new Set<string>();
  for (let item = queue.shift(); item !== undefined; item = queue.shift()) {
    const { file } = item;
    if (seen.has(file) || !/\.tsx?$/.test(file)) continue;
    seen.add(file);
    const from = owner(workspaces, file) ?? item.importer;
    for (const specifier of valueSpecifiers(file, readFileSync(join(root, file), "utf8"))) {
      if (specifier.startsWith("<non-literal")) {
        missing.add(`${file}: unreadable dynamic import ${specifier}`);
        continue;
      }
      if (specifier.startsWith(".")) {
        queue.push({ file: relative(root, resolve(root, dirname(file), specifier)), importer: from });
        continue;
      }
      if (isBuiltin(specifier)) continue;
      const name = packageName(specifier);
      if (from && from.name !== name && !from.dependencies.has(name)) missing.add(`${from.name} -> ${name} (${file})`);
      const next = resolveWorkspaceImport(workspaces, specifier);
      if (next) queue.push({ file: next, importer: owner(workspaces, next) });
    }
  }
  return { missing: [...missing].sort(), reached: [...seen].sort() };
}

describe("worker, MCP and migrate images", () => {
  it("list every package their runtime code imports under dependencies, which survive the prod install", () => {
    expect(walkProductionImports().missing).toEqual([]);
  });

  it("never reach the mock server or the demo fixtures", () => {
    expect(walkProductionImports().reached.filter((file) => file.startsWith("mocks/"))).toEqual([]);
  });
});

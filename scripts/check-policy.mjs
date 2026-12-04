#!/usr/bin/env node
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import ts from "typescript";

const ROOTS = ["apps", "services", "packages", "mocks", "scripts"];
const CODE = /\.(ts|tsx|js|jsx|mjs|cjs)$/;
const SQL = /\.sql$/;
const SKIP_DIRS = new Set([
  "node_modules",
  ".next",
  "dist",
  "build",
  "coverage",
  ".turbo",
  "migrations",
  "generated",
  "playwright-report",
  "test-results",
]);
const SKIP_FILES = [/\.d\.ts$/, /\.gen\.(ts|tsx|js)$/, /next-env\.d\.ts$/];
const ALLOWED_COMMENT = [
  /^\/\/\s*@ts-expect-error\s+\S/,
  /^\/\/\s*eslint-disable-next-line\s+\S+.*\s--\s+\S/,
  /^\/\/\/\s*<reference\s/,
  /^#!/,
];
const LAYOUT_EFFECT_HOME = ["packages", "ui", "src", "hooks", "use-measured.ts"].join(sep);

function walk(dir, out) {
  let entries;
  try {
    entries = readdirSync(dir);
  } catch {
    return out;
  }
  for (const name of entries) {
    if (SKIP_DIRS.has(name)) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if ((CODE.test(name) || SQL.test(name)) && !SKIP_FILES.some((r) => r.test(name))) out.push(full);
  }
  return out;
}

function lineOf(text, pos) {
  return text.slice(0, pos).split("\n").length;
}

function hookNameOf(node) {
  if (ts.isIdentifier(node)) return node.text;
  if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression))
    return node.argumentExpression.text;
  return undefined;
}

function scriptKindOf(file) {
  if (file.endsWith("x")) return ts.ScriptKind.TSX;
  if (file.endsWith(".ts")) return ts.ScriptKind.TS;
  return ts.ScriptKind.JS;
}

function codeFindings(file, rel, text) {
  const kind = scriptKindOf(file);
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
  const findings = [];
  const seen = new Set();
  const report = (pos, message) => findings.push(`${rel}:${lineOf(text, pos)}  ${message}`);

  const checkComments = (ranges) => {
    for (const range of ranges ?? []) {
      if (seen.has(range.pos)) continue;
      seen.add(range.pos);
      const body = text.slice(range.pos, range.end);
      if (!ALLOWED_COMMENT.some((r) => r.test(body))) report(range.pos, "comment in code");
    }
  };

  const visit = (node) => {
    checkComments(ts.getLeadingCommentRanges(text, node.pos));
    checkComments(ts.getTrailingCommentRanges(text, node.end));
    const name = hookNameOf(node);
    if (name === "useEffect") report(node.getStart(source), "useEffect is not allowed");
    if (name === "useLayoutEffect" && rel !== LAYOUT_EFFECT_HOME)
      report(node.getStart(source), `useLayoutEffect only in ${LAYOUT_EFFECT_HOME}`);
    for (const child of node.getChildren(source)) visit(child);
  };
  visit(source);
  return findings;
}

function sqlFindings(rel, text) {
  const findings = [];
  const stripped = text.replace(/'(?:[^']|'')*'/g, (m) => " ".repeat(m.length));
  for (const match of stripped.matchAll(/--[^\n]*|\/\*[\s\S]*?\*\//g)) {
    findings.push(`${rel}:${lineOf(text, match.index)}  comment in SQL`);
  }
  return findings;
}

const cwd = process.cwd();
const files = ROOTS.flatMap((root) => walk(join(cwd, root), []));
const findings = files.flatMap((file) => {
  const rel = relative(cwd, file);
  const text = readFileSync(file, "utf8");
  return SQL.test(file) ? sqlFindings(rel, text) : codeFindings(file, rel, text);
});

if (findings.length > 0) {
  process.stderr.write(
    `${findings.join("\n")}\n\ncheck:policy failed: ${findings.length} finding(s). See docs/engineering-guidelines.md.\n`,
  );
  process.exitCode = 1;
} else {
  process.stdout.write(`check:policy ok (${files.length} files)\n`);
}

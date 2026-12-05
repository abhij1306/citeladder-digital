#!/usr/bin/env node
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import ts from "typescript";

const ROOTS = ["apps", "services", "packages", "mocks", "scripts"];
const CODE = /\.(ts|tsx|js|jsx|mjs|cjs)$/;
const POLICY_FILE = join("scripts", "check-policy.mjs");
const MAX_FONT_WEIGHT = 500;
const HEAVY_CLASS = [/\bfont-(?:semi|extra)?bold\b/, /\bfont-black\b/];
const WEIGHT_VALUE = [
  /\bfont-\[(\d+)\]/g,
  /\bfont-?[wW]eight["']?\s*[:=]\s*(?:\{\s*)?["']?(\d+|bold|bolder)\b/g,
  /\bfont\s*:\s*(?:italic\s+)?(\d+|bold|bolder)\b/g,
];
const TOKENS = join("docs", "design", "tokens.json");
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
    else if ((CODE.test(name) || isSql(name) || isCss(name)) && !SKIP_FILES.some((r) => r.test(name))) out.push(full);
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

function heavyValue(value) {
  return value === "bold" || value === "bolder" || Number(value) > MAX_FONT_WEIGHT;
}

function heavyValueIn(line) {
  return WEIGHT_VALUE.some((pattern) => [...line.matchAll(pattern)].some((match) => heavyValue(match[1])));
}

function weightFindings(rel, text) {
  const findings = [];
  text.split("\n").forEach((line, index) => {
    if (HEAVY_CLASS.some((pattern) => pattern.test(line)) || heavyValueIn(line))
      findings.push(`${rel}:${index + 1}  font weight above ${MAX_FONT_WEIGHT}`);
  });
  return findings;
}

function tokenWeightFindings(cwd) {
  const text = readFileSync(join(cwd, TOKENS), "utf8");
  return [...text.matchAll(/"fontWeight":\s*(\d+)/g)]
    .filter((match) => Number(match[1]) > MAX_FONT_WEIGHT)
    .map((match) => `${TOKENS}:${lineOf(text, match.index)}  font weight above ${MAX_FONT_WEIGHT}`);
}

function isSql(name) {
  return name.endsWith(".sql");
}

function isCss(name) {
  return name.endsWith(".css");
}

function fileFindings(file, rel, text) {
  if (isSql(file)) return sqlFindings(rel, text);
  if (isCss(file)) return weightFindings(rel, text);
  const weights = rel === POLICY_FILE ? [] : weightFindings(rel, text);
  return [...codeFindings(file, rel, text), ...weights];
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
const findings = [
  ...files.flatMap((file) => fileFindings(file, relative(cwd, file), readFileSync(file, "utf8"))),
  ...tokenWeightFindings(cwd),
];

if (findings.length > 0) {
  process.stderr.write(
    `${findings.join("\n")}\n\ncheck:policy failed: ${findings.length} finding(s). See docs/engineering-guidelines.md.\n`,
  );
  process.exitCode = 1;
} else {
  process.stdout.write(`check:policy ok (${files.length} files)\n`);
}

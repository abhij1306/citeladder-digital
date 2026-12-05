import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const SCRIPT = resolve("scripts/check-policy.mjs");
const FONT = "font";
const trees: string[] = [];

function policyOn(files: Readonly<Record<string, string>>, tokens = '{ "fontWeight": 500 }') {
  const root = mkdtempSync(join(tmpdir(), "policy-"));
  trees.push(root);
  mkdirSync(join(root, "docs", "design"), { recursive: true });
  writeFileSync(join(root, "docs", "design", "tokens.json"), tokens);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  const run = spawnSync("node", [SCRIPT], {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, NODE_PATH: resolve("node_modules") },
  });
  return { status: run.status, output: `${run.stdout}${run.stderr}` };
}

afterEach(() => {
  for (const root of trees.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe("check:policy font weights", () => {
  it("allows 400 and 500", () => {
    const result = policyOn({
      "packages/ui/a.tsx": 'export const A = <p className="font-medium font-[500]" style={{ fontWeight: 500 }} />;\n',
      "packages/ui/a.css": ".a { font-weight: 400; font: 500 14px Geist; }\n",
    });
    expect(result.status).toBe(0);
  });

  it.each([
    ["a 501 style weight", `export const A = { ${FONT}Weight: 501 };\n`],
    ["a 550 JSX weight", `export const A = <text ${FONT}Weight={550} />;\n`],
    ["a 1000 arbitrary class", `export const A = "${FONT}-[1000]";\n`],
    ["the semibold class", `export const A = "${FONT}-semibold";\n`],
    ["a bold JSX weight", `export const A = <text ${FONT}Weight="bold" />;\n`],
  ])("refuses %s in code", (_label, text) => {
    const result = policyOn({ "packages/ui/a.tsx": text });
    expect(result.status).toBe(1);
    expect(result.output).toContain("font weight above 500");
  });

  it("refuses heavy CSS and token weights", () => {
    const result = policyOn(
      { "packages/ui/a.css": `.a { ${FONT}-weight: 550; }\n.b { ${FONT}: bold 14px Geist; }\n` },
      `{ "${FONT}Weight": 600 }`,
    );
    expect(result.output.match(/font weight above 500/g)).toHaveLength(3);
  });
});

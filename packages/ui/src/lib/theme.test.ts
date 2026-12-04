import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { contrast, themeVariables, type ThemeName } from "./contrast";

const css = readFileSync(join(import.meta.dirname, "../../styles/theme.css"), "utf8");
const themes = themeVariables(css);

function color(theme: ThemeName, name: string): string {
  const value = themes[theme].get(`--${name}`);
  if (value === undefined) throw new Error(`--${name} missing in ${theme}`);
  return value;
}

const textPairs: [string, string][] = [
  ["foreground", "background"],
  ["foreground", "card"],
  ["foreground", "muted"],
  ["foreground", "popover"],
  ["muted-foreground", "background"],
  ["muted-foreground", "card"],
  ["muted-foreground", "muted"],
  ["primary-foreground", "primary"],
  ["accent-foreground", "accent-soft"],
  ["on-accent", "accent"],
  ["positive", "positive-soft"],
  ["positive", "card"],
  ["negative", "negative-soft"],
  ["negative", "card"],
  ["warning", "warning-soft"],
  ["warning", "card"],
  ["info", "info-soft"],
  ["info", "card"],
];

const markPairs: [string, string][] = [
  ["input", "card"],
  ["ring", "background"],
  ["ring", "card"],
  ["ring", "muted"],
  ["chart-1", "card"],
  ["chart-2", "card"],
  ["chart-3", "card"],
  ["chart-4", "card"],
];

describe.each(["light", "dark"] as const)("%s theme", (theme) => {
  it.each(textPairs)("%s on %s reaches 4.5:1", (ink, ground) => {
    expect(contrast(color(theme, ink), color(theme, ground))).toBeGreaterThanOrEqual(4.5);
  });

  it.each(markPairs)("%s on %s reaches 3:1", (mark, ground) => {
    expect(contrast(color(theme, mark), color(theme, ground))).toBeGreaterThanOrEqual(3);
  });
});

describe("dark layers", () => {
  it("start from the owner's ground and step lighter by at least 1.05:1", () => {
    expect(color("dark", "background")).toBe("#131211");
    expect(contrast(color("dark", "background"), color("dark", "card"))).toBeGreaterThanOrEqual(1.05);
    expect(contrast(color("dark", "card"), color("dark", "muted"))).toBeGreaterThanOrEqual(1.05);
  });

  it("match between the system preference block and the explicit dark theme", () => {
    const media = css.slice(
      css.indexOf("@media (prefers-color-scheme: dark)"),
      css.indexOf(':root[data-theme="dark"]'),
    );
    for (const [name, value] of themes.dark) {
      if (themes.light.get(name) !== value) expect(media).toContain(`${name}: ${value};`);
    }
  });
});

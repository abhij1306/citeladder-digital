import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";
import postgres from "postgres";

export const FINAL_SHOTS = "test-results/screens/final";
export const DEMO = "demo_home_textiles";
export const SHOT_THEMES = ["light", "dark"] as const;
export const SHOT_WIDTHS = [
  { label: "desktop", width: 1440, height: 900 },
  { label: "390", width: 390, height: 844 },
] as const;
const TALLEST_SHOT = 6000;
const MAX_FONT_WEIGHT = 500;

export type Screen = { readonly name: string; readonly path: string; readonly title: string | RegExp };

export async function signIn(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: /Cube27 Admin/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Home" })).toBeVisible();
}

export async function withSql<T>(work: (sql: postgres.Sql) => Promise<T>): Promise<T> {
  const sql = postgres(process.env["DATABASE_URL"] ?? "", { max: 1, onnotice: () => undefined });
  try {
    return await work(sql);
  } finally {
    await sql.end({ timeout: 5 });
  }
}

async function shootWholeMain(page: Page, path: string) {
  const viewport = page.viewportSize() ?? { width: 1440, height: 900 };
  const height: unknown = await page.evaluate(
    "(() => { const main = document.querySelector('main'); return main ? Math.ceil(main.getBoundingClientRect().top + main.scrollHeight) : 0; })()",
  );
  const wanted = Math.min(TALLEST_SHOT, Math.max(viewport.height, typeof height === "number" ? height : 0));
  await page.setViewportSize({ width: viewport.width, height: wanted });
  await page.screenshot({ path, animations: "disabled" });
  await page.setViewportSize(viewport);
}

export async function checkScreen(page: Page, input: { screen: Screen; theme: string; width: number; label: string }) {
  await page.goto(input.screen.path);
  await expect(page.getByRole("heading", { level: 1, name: input.screen.title })).toBeVisible();
  await expect(page.locator("[aria-busy=true]")).toHaveCount(0);
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations.map((violation) => `${violation.id}: ${violation.help}`)).toEqual([]);
  const overflow: unknown = await page.evaluate(
    "document.documentElement.scrollWidth - document.documentElement.clientWidth",
  );
  expect(overflow).toBe(0);
  const heaviest: unknown = await page.evaluate(
    "Math.max(...Array.from(document.querySelectorAll('body *'), (node) => Number(getComputedStyle(node).fontWeight) || 400))",
  );
  expect(heaviest).toBeLessThanOrEqual(MAX_FONT_WEIGHT);
  await shootWholeMain(page, `${FINAL_SHOTS}/${input.screen.name}-${input.theme}-${input.label}.png`);
}

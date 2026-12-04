import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

const themes = ["light", "dark"] as const;
const shotDir = process.env["UPDATE_DIRECTION_SHOTS"] === "1" ? "docs/design/direction" : "test-results";

for (const theme of themes) {
  test.describe(`UI kit in the ${theme} theme`, () => {
    test.use({ colorScheme: theme, viewport: { width: 1440, height: 900 } });

    test("renders the shell, figures and parts with no axe violations", async ({ page }) => {
      await page.goto("/ui");
      await expect(page.getByRole("heading", { level: 1, name: "Revenue truth" })).toBeVisible();
      await expect(page.getByRole("navigation", { name: "Main navigation" })).toBeVisible();
      await expect(page.getByRole("link", { name: "Revenue truth" })).toHaveAttribute("aria-current", "page");
      for (const figure of ["₹9.6L", "₹4.8L", "₹6.1L", "38 orders"]) {
        await expect(page.getByRole("definition").filter({ hasText: figure })).toBeVisible();
      }
      await expect(page.getByRole("complementary", { name: "AI summary" })).toContainText("1 Action raised.");
      await expect(page.getByRole("tab", { name: "To review (12)", selected: true })).toBeVisible();
      await expect(page.locator(".recharts-bar-rectangle").first()).toBeVisible();

      const results = await new AxeBuilder({ page }).analyze();
      expect(results.violations.map((violation) => `${violation.id}: ${violation.help}`)).toEqual([]);

      await page.screenshot({ path: `${shotDir}/ui-${theme}.png` });
      await page.setViewportSize({ width: 1440, height: 2000 });
      await page.screenshot({ path: `${shotDir}/ui-${theme}-full.png` });
    });
  });
}

test("collapses the sidebar to an icon rail under 1280 px and keeps names for assistive technology", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto("/ui");
  const rail = await page.getByRole("navigation", { name: "Main navigation" }).boundingBox();
  expect(rail?.width).toBeLessThanOrEqual(56);
  const label = await page.getByText("Contacts and segments").boundingBox();
  expect(label?.width).toBeLessThanOrEqual(1);
  await expect(page.getByRole("link", { name: "Revenue truth" })).toHaveAttribute("aria-current", "page");
  const overflow = await page.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth");
  expect(overflow).toBe(0);
});

for (const width of [390, 320]) {
  test(`never scrolls the window sideways at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto("/ui");
    await expect(page.getByRole("heading", { level: 1, name: "Revenue truth" })).toBeVisible();
    const overflow = await page.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth");
    expect(overflow).toBe(0);
    await page.screenshot({ path: `test-results/ui-${width}.png` });
  });
}

test("moves between tabs with the arrow keys", async ({ page }) => {
  await page.goto("/ui");
  await page.getByRole("tab", { name: "To review (12)" }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", { name: "Approved, measuring (7)" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("heading", { name: "Nothing is being measured" })).toBeVisible();
});

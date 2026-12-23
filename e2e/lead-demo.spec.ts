import { expect, test } from "@playwright/test";
import { checkScreen, SHOT_THEMES, SHOT_WIDTHS, signIn } from "./final-screens.ts";

const client = "/c/demo_kitchen_studio";
const november = "?period=2026-11";

test("the lead demo client reads as one story from Home to its Actions", async ({ page }) => {
  await signIn(page);
  await page.goto(`${client}${november}`);
  await expect(page.locator("dl > div")).toContainText([
    "Leads125",
    "Spend₹1.5L",
    "Cost per lead₹1,531",
    "Customers12",
  ]);
  await expect(page.getByRole("banner")).toContainText("Sample data");
  await expect(page.getByRole("region", { name: "Running now" })).toContainText("Kitchen lead form");

  await page.goto(`${client}/revenue${november}`);
  await expect(page.locator("dl > div")).toContainText(["Leads recorded125", "Claimed by platforms122 leads"]);
  await expect(page.getByRole("banner")).toContainText("Sample data");

  await page.goto(`${client}/conversion${november}`);
  await expect(page.locator("main:not([aria-busy])")).toContainText("Sent an enquiry");

  await page.goto(`${client}/actions`);
  await expect(page.locator("main:not([aria-busy])")).toContainText("Find the leads Meta claims for Kitchen lead form");
  await expect(page.locator("main:not([aria-busy])")).toContainText(
    "Move ₹9,000 from Wardrobe landing page to Search: modular kitchen",
  );

  await page.goto(`${client}/settings`);
  await expect(page.locator("main:not([aria-busy])")).toContainText("Lead truth");
  await expect(page.locator("main:not([aria-busy])")).not.toContainText("Stock cover");
});

for (const theme of SHOT_THEMES) {
  for (const { label, width, height } of SHOT_WIDTHS) {
    test.describe(`${theme}, ${label}`, () => {
      test.use({ colorScheme: theme, viewport: { width, height } });

      test("the lead demo client renders cleanly", async ({ page }) => {
        await signIn(page);
        const view = { theme, width, label };
        const home = { name: "demo-lead-home", path: `${client}${november}`, title: "Home" };
        await checkScreen(page, { screen: home, ...view });
        const board = { name: "demo-leads", path: `${client}/leads${november}`, title: "Leads" };
        await checkScreen(page, { screen: board, ...view });
        const actions = { name: "demo-lead-actions", path: `${client}/actions`, title: "Actions" };
        await checkScreen(page, { screen: actions, ...view });
      });
    });
  }
}

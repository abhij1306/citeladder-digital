import { expect, test } from "@playwright/test";
import { checkScreen, DEMO, SHOT_THEMES, SHOT_WIDTHS, signIn, type Screen } from "./final-screens.ts";

const tests = `/c/${DEMO}/conversion/tests`;

test("the funnel names the biggest loss and agrees with the order count", async ({ page }) => {
  await signIn(page);
  await page.goto(`/c/${DEMO}/conversion?period=2026-11`);
  const funnel = page.getByRole("region", { name: "Where visits drop off" });
  await expect(funnel).toContainText("GA4 counted 402 visits with a purchase; Shopify has 402 counted orders");
  await expect(funnel.getByRole("row").filter({ hasText: "Biggest loss" })).toContainText("Added to cart");
});

test("the test log reads a finished split test and explains a weak before and after test", async ({ page }) => {
  await signIn(page);
  await page.goto(tests);
  const log = page.getByRole("region", { name: "Page test list" });
  await expect(log.getByRole("row").filter({ hasText: "first photo" })).toContainText(/Better\s*Keep the change/);
  await log.getByRole("link", { name: /delivery date/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Page test" })).toBeVisible();
  await expect(page.getByText("Before and after are different weeks")).toBeVisible();
});

test("a new test is checked, saved and can be cancelled before its last day", async ({ page }) => {
  await signIn(page);
  await page.goto(tests);
  await page.getByRole("button", { name: "New test" }).click();
  const form = page.getByRole("dialog", { name: "New page test" });
  await form.getByRole("button", { name: "Add test" }).click();
  await expect(form.getByLabel("What do you expect, and why?")).toBeFocused();
  await form.getByLabel("What do you expect, and why?").fill("A shorter page gets more orders");
  await form.getByLabel("What changes on the page?").fill("Half the text");
  await form.getByLabel("Two pages").check();
  await form.getByLabel("Current page").fill("https://demo.example/products/quilt?utm_source=meta");
  await form.getByLabel("New page").fill("/products/quilt");
  await form.getByRole("button", { name: "Add test" }).click();
  await expect(form.getByText("It must differ from the first one")).toBeVisible();
  await form.getByLabel("New page").fill("/products/quilt-short");
  await form.getByRole("button", { name: "Add test" }).click();
  await expect(page.getByText("This test has not started.")).toBeVisible();
  await page.getByRole("button", { name: "Cancel this test" }).click();
  await expect(page.getByText("This test was cancelled before its last day")).toBeVisible();
});

test("the section links keep the chosen month", async ({ page }) => {
  await signIn(page);
  await page.goto(`/c/${DEMO}/conversion?period=2026-10`);
  const sections = page.getByRole("navigation", { name: "Landing page sections" });
  await sections.getByRole("link", { name: "Tests" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Page tests" })).toBeVisible();
  await sections.getByRole("link", { name: "Funnel" }).click();
  await expect(page).toHaveURL(/conversion\?period=2026-10/);
});

test("missing results are marked on their own fields and never read as zero", async ({ page }) => {
  await signIn(page);
  const day = (ago: number) => new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10);
  const created = await page.request.post(`/api/c/${DEMO}/page-tests`, {
    data: {
      design: "entered",
      hypothesis: "A shorter form gets more orders",
      change: "Three fields",
      page: "/pages/festive-bedding",
      goal: "purchase",
      startsOn: day(20),
      endsOn: day(5),
      liftPercent: 20,
      resultSource: "Split testing tool",
    },
  });
  const { id } = (await created.json()) as { id: string };
  await page.goto(`${tests}/${id}`);
  await page.getByLabel("Original: visits").fill("1,000");
  await page.getByLabel("Changed: visits").fill("1010");
  await page.getByLabel("Changed: conversions").fill("60");
  await page.getByRole("button", { name: "Save results" }).click();
  await expect(page.getByLabel("Original: conversions")).toBeFocused();
  await expect(page.getByLabel("Original: conversions")).toHaveAttribute("aria-invalid", "true");
  await page.getByLabel("Original: conversions").fill("30");
  await page.getByRole("button", { name: "Save results" }).click();
  await expect(page.getByRole("region", { name: "Result", exact: true })).toContainText("Better");
  await page.getByRole("button", { name: "Save decision" }).click();
  await expect(page.getByText("Pick what happens next.")).toBeVisible();
  await page.getByLabel("Keep the change").check();
  await page.getByRole("button", { name: "Save decision" }).click();
  await expect(page.getByRole("region", { name: "The test", exact: true })).toContainText("Keep the change");
});

for (const theme of SHOT_THEMES) {
  for (const size of SHOT_WIDTHS) {
    test(`the test log and one test, ${theme}, ${size.label}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: theme });
      await page.setViewportSize({ width: size.width, height: size.height });
      await signIn(page);
      await page.goto(tests);
      const detail = await page.getByRole("link", { name: /delivery date/ }).getAttribute("href");
      const screens: readonly Screen[] = [
        { name: "page-tests", path: tests, title: "Page tests" },
        { name: "page-test", path: detail ?? "", title: "Page test" },
      ];
      for (const screen of screens) await checkScreen(page, { screen, theme, ...size });
    });
  }
}

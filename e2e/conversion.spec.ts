import { expect, test } from "@playwright/test";
import { checkScreen, DEMO, SHOT_THEMES, SHOT_WIDTHS, signIn, type Screen } from "./final-screens.ts";

const tests = `/c/${DEMO}/conversion/tests`;
const audits = `/c/${DEMO}/conversion/audits`;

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

test("a month without visits still says that the numbers are sample data", async ({ page }) => {
  await signIn(page);
  await page.goto(`/c/${DEMO}/conversion?period=2025-01`);
  await expect(page.getByRole("heading", { level: 1, name: "Landing pages" })).toBeVisible();
  await expect(page.getByRole("banner").getByText("Sample data")).toBeVisible();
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

test("a checked page lists what was seen and what to change", async ({ page }) => {
  await signIn(page);
  await page.goto(audits);
  await page.getByRole("link", { name: "/products/baby-blanket-soft-toy-gift-set" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Page check" })).toBeVisible();
  const trust = page.getByRole("region", { name: "Trust" });
  await expect(trust).toContainText("The page says nothing about delivery.");
  await expect(page.getByRole("region", { name: "Speed" })).toContainText("1,940 ms");
  await expect(page.getByRole("main")).not.toContainText("98765");
});

test("a check that cannot start says why and keeps the keyboard in the form", async ({ page }) => {
  await signIn(page);
  await page.goto(audits);
  await page.route("**/page-audits", (route) => route.fulfill({ json: { kind: "too_many" } }));
  const form = page.getByRole("region", { name: "Check a page" });
  await form.getByLabel("Page address").fill("https://shop.example.test/offer");
  await form.getByRole("button", { name: "Check page" }).click();
  await expect(form.getByRole("alert")).toContainText("hourly limit of page checks");
  await expect(form.getByRole("button", { name: "Check page" })).toBeFocused();
  await expect(form.getByLabel("Page address")).not.toHaveAttribute("aria-invalid", "true");
});

test("only the client's own public pages can be checked", async ({ page }) => {
  const host = `e2e-${Date.now().toString(36)}.example.test`;
  await signIn(page);
  await page.goto(audits);
  const form = page.getByRole("region", { name: "Check a page" });
  await form.getByLabel("Page address").fill("http://127.0.0.1/admin");
  await form.getByRole("button", { name: "Check page" }).click();
  await expect(form).toContainText("Enter the full address of a public page");
  await form.getByLabel("Page address").fill(`${host}/offer`);
  await form.getByRole("button", { name: "Check page" }).click();
  await expect(form).toContainText(`${host} is not on this client's site list yet.`);
  await form.getByRole("button", { name: "Add it and check the page" }).click();
  await expect(page.getByText("The page could not be reached.")).toBeVisible({ timeout: 30_000 });
  await page.goto(audits);
  await page.getByRole("button", { name: `Remove ${host}` }).click();
  await expect(page.getByRole("button", { name: `Remove ${host}` })).toHaveCount(0);
});

for (const theme of SHOT_THEMES) {
  for (const size of SHOT_WIDTHS) {
    test(`page checks and tests, ${theme}, ${size.label}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: theme });
      await page.setViewportSize({ width: size.width, height: size.height });
      await signIn(page);
      await page.goto(tests);
      const detail = await page.getByRole("link", { name: /delivery date/ }).getAttribute("href");
      await page.goto(audits);
      const checked = await page.getByRole("link", { name: /soft-toy/ }).getAttribute("href");
      const screens: readonly Screen[] = [
        { name: "page-checks", path: audits, title: "Page checks" },
        { name: "page-check", path: checked ?? "", title: "Page check" },
        { name: "page-tests", path: tests, title: "Page tests" },
        { name: "page-test", path: detail ?? "", title: "Page test" },
      ];
      for (const screen of screens) await checkScreen(page, { screen, theme, ...size });
    });
  }
}

import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const shots = "test-results/screens/M8";
const SECRET = "shpss_e2e_client_secret";
const NEW_SECRET = "shpss_e2e_replaced_secret";
const TOKEN = "EAAB-e2e-system-user-token";

async function signIn(page: Page, name: RegExp) {
  await page.goto("/");
  await page.getByRole("button", { name }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Home" })).toBeVisible();
}

async function expectNoAxeViolations(page: Page) {
  for (const dialog of await page.getByRole("dialog").all()) {
    await dialog.evaluate((element) =>
      Promise.all(element.getAnimations().map(({ finished }: { finished: Promise<unknown> }) => finished)),
    );
  }
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations.map((violation) => `${violation.id}: ${violation.help}`)).toEqual([]);
}

const setup = (page: Page) => page.getByRole("region", { name: "Connect accounts" });
const step = (page: Page, name: string) => setup(page).getByRole("listitem").filter({ hasText: name });

test.use({ viewport: { width: 1440, height: 900 } });
test.setTimeout(90_000);
test.skip(!process.env["REDIS_URL"], "needs the worker");

test("an admin connects the store and an ad account from an empty client", async ({ page, browser }) => {
  await signIn(page, /Demo Admin/);
  const id = `e2e_c${Date.now().toString(36).slice(-6)}`;
  const created = await page.request.post("/api/admin/clients", {
    data: { name: `E2E accounts ${id}`, slug: id, timezone: "Asia/Kolkata" },
  });
  expect(created.ok()).toBe(true);
  try {
    await page.goto(`/c/${id}`);
    await expect(setup(page).getByRole("listitem")).toHaveCount(3);
    await expect(setup(page)).toContainText("0 of 3 connected");
    await expectNoAxeViolations(page);
    await page.screenshot({ path: `${shots}/setup-light.png` });

    await page.getByRole("button", { name: "Connect Shopify" }).click();
    const dialog = page.getByRole("dialog", { name: "Connect Shopify" });
    await dialog.getByRole("button", { name: "Save and test" }).click();
    await expect(dialog.getByLabel("Shop domain")).toBeFocused();
    await expect(dialog.getByText("Enter the store's myshopify.com address.")).toBeVisible();
    await expect(dialog.getByText("Enter the app's client secret, without spaces.")).toBeVisible();
    await expectNoAxeViolations(page);
    await page.screenshot({ path: `${shots}/connect-shopify-light.png` });
    await dialog.getByLabel("Shop domain").fill("https://demo.myshopify.com/admin");
    await dialog.getByLabel("Client ID").fill("e2e-client-id");
    await dialog.getByLabel("Client secret").fill(SECRET);
    await dialog.getByRole("button", { name: "Save and test" }).click();
    await expect(dialog.getByRole("status")).toContainText("Shopify is connected.");
    await expect(dialog.getByRole("list", { name: "Test results" })).toContainText(/Passed\s*Permissions/);
    await expectNoAxeViolations(page);
    await page.screenshot({ path: `${shots}/connect-result-light.png` });
    await dialog.getByRole("button", { name: "Done" }).click();
    await expect(dialog).toBeHidden();
    await expect(async () => {
      await page.reload();
      await expect(step(page, "Shopify")).toContainText(/Loaded .* records.*Connected/, { timeout: 1_000 });
      await expect(page.getByRole("button", { name: "Share report" })).toBeVisible({ timeout: 1_000 });
    }).toPass({ timeout: 30_000 });

    await page.goto(`/c/${id}/settings`);
    await page.getByRole("button", { name: "Connect Meta Ads" }).click();
    const meta = page.getByRole("dialog", { name: "Connect Meta Ads" });
    await meta.getByLabel("Ad account ID").fill("act_1");
    await meta.getByLabel("System user token").fill(TOKEN);
    await meta.getByRole("button", { name: "Save and test" }).click();
    await expect(meta.getByRole("list", { name: "Test results" })).toBeVisible();
    await meta.getByRole("button", { name: "Done" }).click();

    const row = page.getByRole("region", { name: "Data connections" }).getByRole("row").filter({ hasText: "Shopify" });
    await expect(row).toContainText(/demo\.myshopify\.com.*Direct/);
    await row.getByRole("button", { name: "Manage Shopify" }).click();
    const manage = page.getByRole("dialog", { name: "Shopify connection" });
    await expect(manage).toContainText(/App credentials, set on \d+ \w+/);
    await expectNoAxeViolations(page);
    await page.screenshot({ path: `${shots}/manage-light.png` });
    await manage.getByRole("button", { name: "Test again" }).click();
    await expect(manage.getByRole("status")).toContainText("Shopify is connected.");

    const html = await page.content();
    expect(html).not.toContain(SECRET);
    expect(html).not.toContain(TOKEN);

    await manage.getByRole("button", { name: "Replace credentials" }).click();
    const replace = page.getByRole("dialog", { name: "Replace Shopify credentials" });
    await expect(replace.getByLabel("Client secret")).toHaveValue("");
    await expect(replace.getByLabel("Shop domain")).toHaveCount(0);
    await replace.getByLabel("Client ID").fill("e2e-client-id-2");
    await replace.getByLabel("Client secret").fill(NEW_SECRET);
    await replace.getByRole("button", { name: "Save and test" }).click();
    await expect(replace.getByRole("status")).toContainText("Shopify is connected.");
    await replace.getByRole("button", { name: "Done" }).click();
    await expect(async () => {
      await page.reload();
      await expect(row).toContainText("Healthy", { timeout: 1_000 });
    }).toPass({ timeout: 30_000 });
    expect(await page.content()).not.toContain(NEW_SECRET);

    const invited = await page.request.post("/api/admin/users", {
      data: { name: `Marketer ${id}`, email: `${id}@example.com`, role: "marketer" },
    });
    expect(invited.ok()).toBe(true);
    const marketer = await browser.newPage();
    await signIn(marketer, new RegExp(`Marketer ${id}`));
    await marketer.goto(`/c/${id}/settings`);
    await expect(marketer.getByRole("button", { name: "Connect Google Ads" })).toBeDisabled();
    const refused = await marketer.request.post(`/api/c/${id}/sources`, {
      data: { source: "shopify", auth: "token", account: "demo.myshopify.com", token: "x" },
    });
    expect(refused.status()).toBe(403);
    await marketer.close();

    await row.getByRole("button", { name: "Manage Shopify" }).click();
    await manage.getByRole("button", { name: "Disconnect" }).click();
    await page.getByRole("dialog", { name: "Disconnect Shopify?" }).getByRole("button", { name: "Disconnect" }).click();
    await expect(row.getByRole("button", { name: "Manage Shopify" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Connect Shopify" })).toBeVisible();

    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      const overflow: unknown = await page.evaluate(
        "document.documentElement.scrollWidth - document.documentElement.clientWidth",
      );
      expect(overflow).toBe(0);
    }
    await page.screenshot({ path: `${shots}/setup-390.png` });
    await page.emulateMedia({ colorScheme: "dark" });
    await page.setViewportSize({ width: 1440, height: 900 });
    await expectNoAxeViolations(page);
    await page.screenshot({ path: `${shots}/setup-dark.png` });
  } finally {
    const archived = await page.request.patch(`/api/admin/clients/${id}`, { data: { active: false } });
    expect(archived.ok()).toBe(true);
  }
});

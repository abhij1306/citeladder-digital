import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const shots = "test-results/screens/M3";
const demo = { id: "demo_home_textiles", name: "Demo Home Textiles" };
const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1_000)}`.slice(-8);
const created = { id: `e2e_${suffix}`, name: `E2E Linen ${suffix}` };

async function signIn(page: Page) {
  await page.goto("/");
  await expect(page).toHaveURL(/\/login$/);
  await page.getByRole("button", { name: /Demo Admin/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Home" })).toBeVisible();
}

function switcher(page: Page, name: string) {
  return page.getByRole("button", { name: new RegExp(`^${name} \\d+ clients?$`) });
}

async function expectNoAxeViolations(page: Page) {
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations.map((violation) => `${violation.id}: ${violation.help}`)).toEqual([]);
}

test.describe.configure({ mode: "serial" });

test.describe("shell, dev sign-in and admin", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("signs in with the dev user picker and opens the demo client", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
    await expectNoAxeViolations(page);
    await page.screenshot({ path: `${shots}/login-light.png` });
    await page.getByRole("button", { name: /Demo Admin/ }).click();
    await expect(page).toHaveURL(new RegExp(`/c/${demo.id}$`));
    await expect(switcher(page, demo.name)).toBeVisible();
    await expect(page.getByRole("link", { name: "Home" })).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("link", { name: /^Actions/ })).toHaveAttribute("href", `/c/${demo.id}/actions`);
    await expect(page.getByText("Attributed revenue")).toBeVisible();
    await expectNoAxeViolations(page);
    await page.getByRole("link", { name: "Products" }).click();
    await expect(page).toHaveURL(new RegExp(`/c/${demo.id}/products$`));
    await expect(page.getByRole("link", { name: "Products" })).toHaveAttribute("aria-current", "page");
  });

  test("an admin creates a client, with in-app validation and an audit entry", async ({ page }) => {
    await signIn(page);
    await page.getByRole("link", { name: "Admin" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Admin" })).toBeVisible();
    await expect(page.getByRole("cell", { name: demo.name, exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Add client" }).click();
    const dialog = page.getByRole("dialog", { name: "Add a client" });
    await dialog.getByLabel("Client ID").fill("Not Valid");
    await dialog.getByRole("button", { name: "Add client" }).click();
    await expect(dialog.getByLabel("Name")).toBeFocused();
    await expect(dialog.getByLabel("Name")).toHaveAttribute("aria-invalid", "true");
    await expect(dialog.getByText("Use 2 to 32 lower-case letters, digits or underscores.")).toBeVisible();
    await expectNoAxeViolations(page);

    await dialog.getByLabel("Name").fill(created.name);
    await dialog.getByLabel("Client ID").fill(demo.id);
    await dialog.getByRole("button", { name: "Add client" }).click();
    await expect(dialog.getByText("A client with this ID already exists. Choose another ID.")).toBeVisible();
    await expect(dialog.getByLabel("Client ID")).toBeFocused();

    await dialog.getByLabel("Client ID").fill(created.id);
    await dialog.getByRole("button", { name: "Add client" }).click();
    await expect(page).toHaveURL(new RegExp(`/c/${created.id}$`));
    await expect(page.getByRole("region", { name: "Connect accounts" })).toBeVisible();
    await page.getByRole("link", { name: "Admin" }).click();
    const row = page.getByRole("row").filter({ hasText: created.name });
    await expect(row).toContainText(created.id);
    await expect(row).toContainText("Asia/Kolkata");
    await expect(row).toContainText("Active");

    await page.getByRole("tab", { name: "Audit log" }).click();
    await expect(
      page
        .getByRole("row")
        .filter({ hasText: `client:${created.id}` })
        .filter({ hasText: "client.create" }),
    ).toContainText("admin@example.com");
    await page.getByRole("tab", { name: /^Clients/ }).click();
    await expectNoAxeViolations(page);
    await page.screenshot({ path: `${shots}/admin-light.png` });
  });

  test("saves, replaces and removes a service key without ever showing it", async ({ page }) => {
    const value = `e2e-${Date.now()}-service-key`;
    await signIn(page);
    await page.goto("/admin");
    await page.getByRole("tab", { name: "Service keys" }).click();
    const row = page.getByRole("row").filter({ hasText: "SearchApi" });
    await expect(row).toContainText("not set");
    await row.getByRole("button", { name: "Add key" }).click();
    const add = page.getByRole("dialog", { name: "Add the SearchApi key" });
    await add.getByLabel("API key").fill("short");
    await add.getByRole("button", { name: "Save key" }).click();
    await expect(add.getByText("Paste the API key: at least 8 characters, without spaces.")).toBeVisible();
    await expectNoAxeViolations(page);
    await add.getByLabel("API key").fill(value);
    await add.getByRole("button", { name: "Save key" }).click();
    await expect(row).toContainText(/Set on \d+ \w+/);
    await row.getByRole("button", { name: "Replace key" }).click();
    const replace = page.getByRole("dialog", { name: "Replace the SearchApi key" });
    await expect(replace.getByLabel("API key")).toHaveValue("");
    await replace.getByLabel("API key").fill(`${value}-2`);
    await replace.getByRole("button", { name: "Save key" }).click();
    await expect(replace).toBeHidden();
    await expect(row).toContainText(/Set on \d+ \w+/);
    await page.screenshot({ path: `${shots}/admin-keys-light.png` });
    await page.reload();
    expect(await page.content()).not.toContain(value);
    await page.getByRole("tab", { name: "Audit log" }).click();
    await expect(
      page
        .getByRole("row")
        .filter({ hasText: "secret.rotated" })
        .filter({ hasText: "secret:SEARCHAPI_API_KEY" })
        .first(),
    ).toBeVisible();
    await page.getByRole("tab", { name: "Service keys" }).click();
    await row.getByRole("button", { name: "More for SearchApi" }).click();
    await page.getByRole("menuitem", { name: "Remove key" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Remove key" }).click();
    await expect(row).toContainText("not set");
  });

  test("switches client from the sidebar with the keyboard and remembers the last one", async ({ page }) => {
    await signIn(page);
    await page.goto(`/c/${demo.id}`);
    await switcher(page, demo.name).focus();
    await page.keyboard.press("Enter");
    const menu = page.getByRole("menu");
    await expect(menu.getByRole("menuitemradio", { name: demo.name })).toHaveAttribute("aria-checked", "true");
    await menu.getByRole("menuitemradio", { name: created.name }).focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(new RegExp(`/c/${created.id}$`));
    await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toContainText(created.name);
    await expect(switcher(page, created.name)).toBeVisible();

    await page.goto("/");
    await expect(page).toHaveURL(new RegExp(`/c/${created.id}$`));
  });

  test("an archived client leaves the switcher and its pages say so", async ({ page }) => {
    await signIn(page);
    await page.goto("/admin");
    await page.getByRole("button", { name: `More for ${created.name}` }).click();
    await page.getByRole("menuitem", { name: "Archive client" }).click();
    await page
      .getByRole("dialog", { name: `Archive ${created.name}?` })
      .getByRole("button", { name: "Archive client" })
      .click();
    await expect(page.getByRole("row").filter({ hasText: created.name })).toContainText("Archived");
    await page.goto(`/c/${created.id}`);
    await expect(page.getByRole("heading", { name: "No active client with this ID" })).toBeVisible();
  });
});

test.describe("shell in the dark theme", () => {
  test.use({ colorScheme: "dark", viewport: { width: 1440, height: 900 } });

  test("renders the shell and admin with no axe violations", async ({ page }) => {
    await signIn(page);
    await expectNoAxeViolations(page);
    await page.screenshot({ path: `${shots}/shell-dark.png` });
    await page.goto("/admin");
    await page.getByRole("tab", { name: /^Users/ }).click();
    await expect(page.getByRole("row").filter({ hasText: "admin@example.com" })).toContainText("You");
    await expectNoAxeViolations(page);
    await page.screenshot({ path: `${shots}/admin-dark.png` });
  });
});

test("a theme chosen in the user menu sticks across reloads", async ({ page }) => {
  await signIn(page);
  await page.getByRole("button", { name: /admin@example\.com/ }).click();
  await page.getByRole("menuitemradio", { name: "Dark" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
});

test("every sidebar link opens its built screen and an unknown address is not found", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  await page.goto(`/c/${demo.id}`);
  const nav = page.getByRole("navigation", { name: "Main navigation" });
  const sections = await nav
    .getByRole("link")
    .evaluateAll((links) =>
      links
        .map((link) => ({ href: link.getAttribute("href") ?? "", label: link.textContent ?? "" }))
        .filter((link) => link.href.startsWith("/")),
    );
  expect(sections.map((section) => section.href)).toEqual([
    `/c/${demo.id}`,
    `/c/${demo.id}/actions`,
    `/c/${demo.id}/alerts`,
    `/c/${demo.id}/goals`,
    `/c/${demo.id}/reports`,
    `/c/${demo.id}/skills`,
    `/c/${demo.id}/revenue`,
    `/c/${demo.id}/products`,
    `/c/${demo.id}/conversion`,
    `/c/${demo.id}/marketplaces`,
    `/c/${demo.id}/creatives`,
    `/c/${demo.id}/competitor-ads`,
    `/c/${demo.id}/campaigns`,
    `/c/${demo.id}/flows`,
    `/c/${demo.id}/contacts`,
    `/c/${demo.id}/creators`,
    `/c/${demo.id}/settings`,
    "/clients",
    "/admin",
  ]);
  for (const section of sections) {
    const response = await page.goto(section.href);
    expect(response?.status()).toBe(200);
    const heading = page.getByRole("heading", { level: 1 });
    await expect.poll(async () => section.label.startsWith(await heading.innerText())).toBe(true);
  }

  await page.goto(`/c/${demo.id}/nowhere`);
  await expect(page.getByRole("heading", { level: 1, name: "Page not found" })).toBeVisible();
  await expect(page.locator('meta[name="robots"][content*="noindex"]').first()).toBeAttached();
  await expect(page.getByText("There is no page at this address")).toBeVisible();
  await expect(page.getByText(/arrive in the next releases/)).toHaveCount(0);
  await expectNoAxeViolations(page);
  await page.emulateMedia({ colorScheme: "dark" });
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Page not found" })).toBeVisible();
  await expectNoAxeViolations(page);
  await page.getByRole("link", { name: "Back to Home" }).click();
  await expect(page).toHaveURL(new RegExp(`/c/${demo.id}$`));

  await page.goto("/c/no_such_client/reports");
  await expect(page.getByRole("heading", { name: "No active client with this ID" })).toBeVisible();
});

for (const width of [390, 320]) {
  test(`admin never scrolls the window sideways at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await signIn(page);
    await page.goto("/admin");
    await expect(page.getByRole("heading", { level: 1, name: "Admin" })).toBeVisible();
    const overflow = await page.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth");
    expect(overflow).toBe(0);
  });
}

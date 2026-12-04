import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const shots = "docs/screens/M3";
const demo = { id: "demo_home_textiles", name: "Demo Home Textiles" };
const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1_000)}`.slice(-8);
const created = { id: `e2e_${suffix}`, name: `E2E Linen ${suffix}` };

async function signIn(page: Page) {
  await page.goto("/");
  await expect(page).toHaveURL(/\/login$/);
  await page.getByRole("button", { name: /Cube27 Admin/ }).click();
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
    await page.getByRole("button", { name: /Cube27 Admin/ }).click();
    await expect(page).toHaveURL(new RegExp(`/c/${demo.id}$`));
    await expect(switcher(page, demo.name)).toBeVisible();
    await expect(page.getByRole("link", { name: "Home" })).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("link", { name: /^Actions/ })).toHaveAttribute("href", `/c/${demo.id}/actions`);
    await expect(page.getByText("Attributed revenue")).toBeVisible();
    await expectNoAxeViolations(page);
    await page.getByRole("link", { name: "Connections and agents" }).click();
    await expect(page.getByRole("heading", { name: "This page is not in the Console yet" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Connections and agents" })).toHaveAttribute("aria-current", "page");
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
    await expect(dialog).toBeHidden();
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
    ).toContainText("admin@cube27.local");
    await page.getByRole("tab", { name: /^Clients/ }).click();
    await expectNoAxeViolations(page);
    await page.screenshot({ path: `${shots}/admin-light.png` });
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
    await expect(page.getByRole("row").filter({ hasText: "admin@cube27.local" })).toContainText("You");
    await expectNoAxeViolations(page);
    await page.screenshot({ path: `${shots}/admin-dark.png` });
  });
});

test("a theme chosen in the user menu sticks across reloads", async ({ page }) => {
  await signIn(page);
  await page.getByRole("button", { name: /admin@cube27\.local/ }).click();
  await page.getByRole("menuitemradio", { name: "Dark" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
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

import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const shots = "test-results/screens/M4";
const demo = "demo_home_textiles";
const flow = `/c/${demo}/flows/${encodeURIComponent("abandoned_checkout:checkout_no_order_7d")}`;

async function signIn(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: /Cube27 Admin/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Home" })).toBeVisible();
}

async function expectNoAxeViolations(page: Page) {
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations.map((violation) => `${violation.id}: ${violation.help}`)).toEqual([]);
}

async function expectNoSidewaysScroll(page: Page) {
  const overflow: unknown = await page.evaluate(
    "document.documentElement.scrollWidth - document.documentElement.clientWidth",
  );
  expect(overflow).toBe(0);
}

test.describe.configure({ mode: "serial" });

test.describe("flows on the demo client", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("lists the demo flows and opens abandoned checkout with November step counts", async ({ page }) => {
    await signIn(page);
    await page.getByRole("link", { name: "Flows" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Flows" })).toBeVisible();
    const row = page.getByRole("row").filter({ hasText: "Abandoned checkout" });
    await expect(row).toContainText(/Live\s*412/);
    await expect(page.getByRole("row").filter({ hasText: "Welcome series" })).toContainText("1,300");
    await expectNoAxeViolations(page);
    await page.screenshot({ path: `${shots}/flows-light.png`, fullPage: true });
    await row.getByRole("link", { name: "Abandoned checkout" }).click();

    await expect(page.getByRole("heading", { level: 1, name: "Abandoned checkout" })).toBeVisible();
    const nav = page.getByRole("navigation", { name: "Main navigation" });
    await expect(nav.getByRole("link", { name: "Flows" })).toHaveAttribute("aria-current", "page");
    const steps = page.getByRole("list", { name: "Steps" }).getByRole("button");
    await expect(steps).toHaveCount(8);
    await expect(steps.nth(0)).toContainText("Shopify: checkout started");
    await expect(steps.nth(0)).toContainText("412 entered");
    await expect(steps.nth(1)).toContainText("1 hour");
    await expect(steps.nth(2)).toContainText("388 sent");
    await expect(steps.nth(2)).toHaveAttribute("aria-pressed", "true");
    await expect(steps.nth(3)).toContainText("41 yes");
    await expect(steps.nth(4)).toContainText("24 hours");
    await expect(steps.nth(5)).toContainText("Still thinking? 5% off");
    await expect(steps.nth(5)).toContainText("301 sent");
    await expect(steps.nth(6)).toContainText("284 added");
    await expect(steps.nth(7)).toContainText("After 7 days");

    const results = page.getByRole("region", { name: "Results", exact: true });
    await expect(results).toContainText("1–30 Nov 2026");
    await expect(results).toContainText(/Entered\s*412/);
    await expect(results).toContainText(/Ordered\s*31\s*Revenue\s*₹71K/);
    const byStep = page.getByRole("region", { name: "Results by step" });
    await expect(byStep.getByRole("row")).toHaveCount(4);
    await expect(byStep.getByRole("row").filter({ hasText: "WhatsApp reminder" })).toContainText(/388\s*31\s*₹71,000/);
    await expect(byStep.getByRole("row").filter({ hasText: "Email offer" })).toContainText(/301\s*0\s*₹0/);
    await expect(page.getByRole("region", { name: "Step: WhatsApp reminder" })).toContainText(/Send window\s*—not set/);
    await expectNoAxeViolations(page);
    await page.screenshot({ path: `${shots}/flow-light.png`, fullPage: true });
  });

  test("edits a wait and an offer with the keyboard, validating in the app", async ({ page }) => {
    await signIn(page);
    await page.goto(flow);
    const steps = page.getByRole("list", { name: "Steps" }).getByRole("button");
    await steps.nth(5).focus();
    await page.keyboard.press("Enter");
    const settings = page.getByRole("region", { name: "Step: Email offer" });
    await expect(settings.getByLabel("Offer code")).toHaveValue("CART5");
    await settings.getByLabel("Discount (%)").fill("95");
    await steps.nth(1).click();
    await expect(page.getByLabel("Wait before reminder (hours)")).toHaveValue("1");
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByLabel("Discount (%)")).toBeFocused();
    await expect(page.getByLabel("Discount (%)")).toHaveAttribute("aria-invalid", "true");
    await expect(page.getByText("Enter a whole percent from 1 to 90.")).toBeVisible();
    await expectNoAxeViolations(page);

    await page.getByLabel("Discount (%)").fill("10");
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "n8n" })).toHaveText(
      "n8n is not connected for this client, so nothing changed.",
    );
    await page.getByRole("button", { name: "Pause" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "n8n" })).toHaveText(
      "n8n is not connected for this client, so nothing changed.",
    );
    await expect(page.getByText("Live", { exact: true })).toBeVisible();
  });

  test("renders in dark mode and at phone width without sideways scroll", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "dark" });
    await signIn(page);
    await page.goto(`/c/${demo}/flows`);
    await expect(page.getByRole("heading", { level: 1, name: "Flows" })).toBeVisible();
    await expectNoAxeViolations(page);
    await page.screenshot({ path: `${shots}/flows-dark.png`, fullPage: true });
    await page.goto(flow);
    await expect(page.getByRole("heading", { level: 1, name: "Abandoned checkout" })).toBeVisible();
    await expectNoAxeViolations(page);
    await page.screenshot({ path: `${shots}/flow-dark.png`, fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await expectNoSidewaysScroll(page);
  });
});

test.describe("contacts and segments on the demo client", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("shows contact KPIs, segments and hashed contacts", async ({ page }) => {
    await signIn(page);
    await page.getByRole("link", { name: "Contacts and segments" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Contacts and segments" })).toBeVisible();
    const kpis = page.getByRole("definition");
    await expect(kpis).toHaveText(["18,420", "12,900", "6,100", "325"]);
    const segments = page.getByRole("region", { name: "Segments", exact: true });
    await expect(segments.getByRole("row").filter({ hasText: "Checkout started, no order (7 days)" })).toContainText(
      /412\s*301\s*388\s*Meta retargeting\s*Abandoned checkout/,
    );
    await expect(segments.getByRole("row").filter({ hasText: "Repeat buyers" })).toContainText(
      /1,380\s*1,120\s*890\s*Meta lookalike seed/,
    );
    await expect(segments.getByRole("row")).toHaveCount(8);
    const contacts = page.getByRole("region", { name: "Contacts", exact: true });
    await expect(contacts.getByRole("row")).toHaveCount(51);
    await expect(contacts.getByRole("row").nth(1)).toContainText(/Customer \d{5}/);
    await expect(contacts).not.toContainText("@");
    await expectNoAxeViolations(page);
    await page.screenshot({ path: `${shots}/contacts-light.png`, fullPage: true });
  });

  test("validates a new segment and audits the worker's not connected answer", async ({ page }) => {
    await signIn(page);
    await page.goto(`/c/${demo}/contacts`);
    await page.getByRole("button", { name: "New segment" }).click();
    const dialog = page.getByRole("dialog", { name: "New segment" });
    await dialog.getByLabel("Lives in a city").check();
    await dialog.getByRole("button", { name: "Create segment" }).click();
    await expect(dialog.getByLabel("Name")).toBeFocused();
    await expect(dialog.getByText("Enter a name with letters or digits, up to 80 characters.")).toBeVisible();
    await expect(dialog.getByText("Enter the city, such as Pune.")).toBeVisible();
    await expectNoAxeViolations(page);
    await dialog.getByLabel("Name").fill("Pune buyers");
    await dialog.getByRole("textbox", { name: "City" }).fill("Pune");
    await dialog.getByRole("button", { name: "Create segment" }).click();
    await expect(dialog.getByRole("alert")).toHaveText("Twenty is not connected for this client, so nothing changed.");
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await page.goto("/admin");
    await page.getByRole("tab", { name: "Audit log" }).click();
    await expect(
      page
        .getByRole("row")
        .filter({ hasText: `segment:${demo}:Pune buyers` })
        .filter({ hasText: "segment.create" })
        .first(),
    ).toContainText("admin@cube27.local");
  });

  test("renders in dark mode and at phone width without sideways scroll", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "dark" });
    await signIn(page);
    await page.goto(`/c/${demo}/contacts`);
    await expect(page.getByRole("heading", { level: 1, name: "Contacts and segments" })).toBeVisible();
    await expectNoAxeViolations(page);
    await page.screenshot({ path: `${shots}/contacts-dark.png`, fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await expectNoSidewaysScroll(page);
  });
});

test.describe("a client with no flows or contacts", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("explains what will appear instead of empty tables", async ({ page }) => {
    await signIn(page);
    const id = `e2e_empty_${Date.now().toString(36).slice(-6)}`;
    const created = await page.request.post("/api/admin/clients", {
      data: { name: `Empty ${id}`, slug: id, timezone: "Asia/Kolkata" },
    });
    expect(created.status()).toBe(201);
    await page.goto(`/c/${id}/flows`);
    await expect(page.getByRole("heading", { name: "No flows yet" })).toBeVisible();
    await expect(page.getByRole("table")).toHaveCount(0);
    await page.goto(`/c/${id}/contacts`);
    await expect(page.getByRole("heading", { name: "No contacts yet" })).toBeVisible();
    await expect(page.getByRole("button", { name: "New segment" })).toBeVisible();
    await expect(page.getByRole("table")).toHaveCount(0);
    await expectNoAxeViolations(page);
    await page.screenshot({ path: `${shots}/contacts-empty-light.png` });
  });
});

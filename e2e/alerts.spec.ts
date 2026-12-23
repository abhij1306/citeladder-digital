import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { withSql } from "./final-screens.ts";

const demo = "demo_home_textiles";

async function signIn(page: Page, name: RegExp) {
  await page.goto("/");
  await page.getByRole("button", { name }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Home" })).toBeVisible();
}

const people = (page: Page) => page.getByRole("region", { name: "Who gets messages" });
const rules = (page: Page) => page.getByRole("region", { name: "What raises an alert" });

test.describe.configure({ mode: "serial" });

test("an admin reads the alerts, changes a rule and lists who is told", async ({ page }) => {
  await signIn(page, /Demo Admin/);
  await page.getByRole("link", { name: "Alerts", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Alerts" })).toBeVisible();
  const recent = page.getByRole("region", { name: "Recent alerts" });
  await expect(recent.getByRole("link").first()).toBeVisible();

  const spike = rules(page).getByRole("row").filter({ hasText: "Ad spend jumps" });
  await spike.getByRole("button", { name: /^50%/ }).click();
  await page.getByLabel("Alert from this change, in percent").fill("5");
  await page.getByRole("button", { name: "Save limit" }).click();
  await expect(page.getByText("Enter a whole number from 10 to 500.")).toBeVisible();
  await expect(page.getByLabel("Alert from this change, in percent")).toBeFocused();
  await page.getByLabel("Alert from this change, in percent").fill("60");
  await page.getByRole("button", { name: "Save limit" }).click();
  await expect(page.getByText("Limit saved for Ad spend jumps.")).toBeVisible();
  await spike.getByRole("switch").click();
  await expect(page.getByText("Ad spend jumps is off. It raises no alerts.")).toBeVisible();
  await page.reload();
  await expect(spike.getByRole("button", { name: /^60%/ })).toBeVisible();
  await expect(spike.getByRole("switch")).not.toBeChecked();
  const restored = await page.request.patch(`/api/c/${demo}/alert-rules/spend_spike`, {
    data: { enabled: true, threshold: 50 },
  });
  expect(restored.ok()).toBe(true);

  await page.getByRole("button", { name: "Add person" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("WhatsApp", { exact: true }).check();
  await dialog.getByLabel("WhatsApp number").fill("98000 00001");
  await dialog.getByRole("button", { name: "Add person" }).click();
  await expect(dialog.getByText("Ask them first, then tick this box.")).toBeVisible();
  const axe = await new AxeBuilder({ page }).analyze();
  expect(axe.violations.map((violation) => `${violation.id}: ${violation.help}`)).toEqual([]);
  await dialog.getByLabel("They agreed to get these messages on WhatsApp").check();
  await dialog.getByRole("button", { name: "Add person" }).click();
  const row = people(page).getByRole("row").filter({ hasText: "+919800000001" });
  await expect(row).toContainText("Nothing sent yet");

  await row.getByRole("switch", { name: /Daily summary/ }).click();
  await expect(page.getByText("Saved what +919800000001 gets.")).toBeVisible();
  await row.getByRole("switch", { name: /Alerts for/ }).click();
  await expect(row).toContainText("Paused");
  await row.getByRole("button", { name: /Send test/ }).click();
  await expect(page.getByText(/Test queued for \+919800000001/)).toBeVisible();
  await expect(row).toContainText("Waiting");
  await page.screenshot({ path: "test-results/screens/alerts.png", fullPage: true });

  await row.getByRole("button", { name: /Remove/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Remove", exact: true }).click();
  await expect(page.getByText("Nobody gets messages yet")).toBeVisible();
});

test("a marketer reads alerts but cannot change them", async ({ page }) => {
  const name = `Alerts reader ${Date.now().toString(36)}`;
  await withSql(
    (sql) => sql`
      insert into core.users (email, name, role)
      values (${`${name.replaceAll(" ", ".").toLowerCase()}@example.com`}, ${name}, 'marketer')`,
  );
  await signIn(page, new RegExp(name));
  await page.goto(`/c/${demo}/alerts`);
  await expect(page.getByRole("button", { name: "Add person" })).toBeDisabled();
  await expect(rules(page).getByRole("switch").first()).toBeDisabled();
  const refused = await page.request.patch(`/api/c/${demo}/alert-rules/spend_spike`, {
    data: { enabled: false, threshold: 50 },
  });
  expect(refused.status()).toBe(403);
});

import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const shots = "test-results/screens/M3";
const demo = "demo_home_textiles";
const settings = `/c/${demo}/settings`;

async function signIn(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: /Demo Admin/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Home" })).toBeVisible();
}

async function expectNoAxeViolations(page: Page) {
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations.map((violation) => `${violation.id}: ${violation.help}`)).toEqual([]);
}

const connections = (page: Page) => page.getByRole("region", { name: "Data connections" });
const agents = (page: Page) => page.getByRole("region", { name: "Agents" });
const agentRow = (page: Page, name: string) => agents(page).getByRole("row").filter({ hasText: name });

test.describe.configure({ mode: "serial" });

test.describe("connections and agents on the demo client", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("lists the demo connections and the twelve checks with their schedules", async ({ page }) => {
    await signIn(page);
    await page.getByRole("link", { name: "Connections and agents" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Connections and agents" })).toBeVisible();
    await expect(page.getByText("Agent cost today $0.00")).toBeVisible();

    const sources = connections(page).getByRole("row");
    await expect(sources).toHaveCount(9);
    await expect(sources.nth(1)).toContainText(/Shopify.*Airbyte\s*Read.*Healthy/);
    await expect(sources.filter({ hasText: "Meta Ads" })).toContainText("Airbyte + Meta Ads MCP");
    await expect(sources.filter({ hasText: "Meta Ads" })).toContainText("Read and manage");
    await expect(sources.filter({ hasText: "WhatsApp Business" })).toContainText("Chatwoot, Cloud API");
    await expect(sources.filter({ hasText: "Instagram, Pinterest" })).toContainText(/Postiz\s*Publish/);
    await expect(connections(page)).toContainText("Times in Asia/Kolkata");

    await expect(agents(page).getByRole("row")).toHaveCount(13);
    const expected = [
      ["Revenue truth", "Weekly, Mon 06:00"],
      ["Profit by product", "Daily 06:00"],
      ["Feed and listing audit", "Weekly, Wed 06:00"],
      ["Paid vs AI answers", "Weekly, Thu 06:00"],
      ["Creative fatigue", "Daily 06:00"],
      ["Customer voice to copy", "Monthly"],
      ["Lifecycle gaps", "Weekly, Fri 06:00"],
      ["Budget pacing and anomalies", "Hourly"],
      ["Incrementality plan", "Quarterly"],
      ["Competitor ads", "Weekly, Mon 07:00"],
      ["Marketplace ads", "Daily 06:30"],
      ["Stock cover", "Daily 07:00"],
    ] as const;
    for (const [index, [name, schedule]] of expected.entries()) {
      const row = agents(page)
        .getByRole("row")
        .nth(index + 1);
      await expect(row).toContainText(name);
      await expect(row).toContainText(schedule);
    }
    await expect(agentRow(page, "Revenue truth")).toContainText("Ad platforms, Shopify orders");
    await expect(agentRow(page, "Revenue truth")).toContainText(/\d+ [A-Z][a-z]{2}\s*1\s*0 of 1\s*\$0\.00/);
    await expect(agentRow(page, "Feed and listing audit")).toContainText(/2\s*0 of 2\s*\$0\.00/);
    await expect(agentRow(page, "Creative fatigue")).toContainText(/2\s*0 of 2/);
    await expect(agentRow(page, "Revenue truth").getByRole("switch", { name: "Revenue truth" })).toBeChecked();
    await expectNoAxeViolations(page);
    await page.screenshot({ path: `${shots}/settings-light.png`, fullPage: true });
  });

  test("turns a check off and on with the keyboard and queues a run now", async ({ page }) => {
    await signIn(page);
    const reset = await page.request.patch(`/api/c/${demo}/checks/incrementality_plan`, { data: { enabled: true } });
    expect(reset.ok()).toBe(true);
    await page.goto(settings);
    const toggle = agentRow(page, "Incrementality plan").getByRole("switch", { name: "Incrementality plan" });
    const runIncrementality = page.getByRole("button", { name: "Run now for Incrementality plan" });
    await toggle.focus();
    await page.keyboard.press("Space");
    await expect(page.getByRole("status").filter({ hasText: "Incrementality plan is off" })).toBeVisible();
    await expect(toggle).not.toBeChecked();
    await expect(runIncrementality).toBeDisabled();
    await page.reload();
    await expect(toggle).not.toBeChecked();
    await toggle.click();
    await expect(page.getByRole("status").filter({ hasText: "Incrementality plan is on" })).toBeVisible();
    await expect(toggle).toBeChecked();
    await expect(runIncrementality).toBeEnabled();

    await page.getByRole("button", { name: "Run now for Revenue truth" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Revenue truth is queued" })).toHaveText(
      "Revenue truth is queued. Its run shows here once the worker starts it.",
    );
    await expectNoAxeViolations(page);
  });

  test("renders in dark mode and at phone width without sideways scroll", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "dark" });
    await signIn(page);
    await page.goto(settings);
    await expect(agentRow(page, "Revenue truth")).toBeVisible();
    await expectNoAxeViolations(page);
    await page.screenshot({ path: `${shots}/settings-dark.png`, fullPage: true });
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      const overflow: unknown = await page.evaluate(
        "document.documentElement.scrollWidth - document.documentElement.clientWidth",
      );
      expect(overflow).toBe(0);
    }
  });
});

test("a new client starts with no connections and adds one through the wizard", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  const id = `e2e_s${Date.now().toString(36).slice(-6)}`;
  const created = await page.request.post("/api/admin/clients", {
    data: { name: `E2E settings ${id}`, slug: id, timezone: "Asia/Kolkata" },
  });
  expect(created.ok()).toBe(true);
  try {
    await page.goto(`/c/${id}/settings`);
    await expect(page.getByRole("heading", { name: "No connections yet" })).toBeVisible();
    await expect(connections(page).getByRole("table")).toHaveCount(0);
    await expect(agentRow(page, "Revenue truth")).toContainText("Not run yet");
    await expectNoAxeViolations(page);
    await page.screenshot({ path: `${shots}/settings-empty-light.png` });

    await page.getByRole("button", { name: "Add connection" }).click();
    const dialog = page.getByRole("dialog", { name: "Add connection" });
    await expect(dialog.getByRole("listitem").filter({ hasText: "Source" })).toHaveAttribute("aria-current", "step");
    await dialog.getByRole("radio", { name: "Google Ads" }).check();
    await dialog.getByRole("button", { name: "Next" }).click();
    await dialog.getByRole("button", { name: "Use Airbyte" }).click();
    const account = dialog.getByLabel("Customer ID");
    await expect(account).toBeFocused();
    await dialog.getByRole("button", { name: "Next" }).click();
    await expect(account).toHaveAttribute("aria-invalid", "true");
    await expect(dialog.getByText("Enter the customer ID, up to 128 characters.")).toBeVisible();
    await account.fill("987-654-3210");
    await page.keyboard.press("Enter");
    await expect(dialog).toContainText(/Through\s*Airbyte \+ Google Ads MCP/);
    await expect(dialog).toContainText(/Customer ID\s*987-654-3210/);
    await expectNoAxeViolations(page);
    await dialog.getByRole("button", { name: "Add connection" }).click();
    await expect(dialog).toBeHidden();
    const row = connections(page).getByRole("row").filter({ hasText: "Google Ads" });
    await expect(row).toContainText(/987-654-3210.*Read; assets only\s*Not synced yet\s*Off/);
  } finally {
    const archived = await page.request.patch(`/api/admin/clients/${id}`, { data: { active: false } });
    expect(archived.ok()).toBe(true);
  }
});

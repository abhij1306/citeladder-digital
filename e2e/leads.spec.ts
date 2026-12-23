import { expect, test, type Page } from "@playwright/test";
import { checkScreen, SHOT_THEMES, SHOT_WIDTHS, signIn, withSql } from "./final-screens.ts";

const DAY_MS = 86_400_000;
const HEADER = "Lead ID,Full Name,Phone,Created Date,Lead Status,Lead Source,Campaign ID,Deal Value";
const client = `e2e_l${Date.now().toString(36).slice(-6)}`;
const leads = `/c/${client}/leads`;

const daysAgo = (days: number) =>
  new Date(Date.now() - days * DAY_MS).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

const FILE = [
  HEADER,
  `S-1,Asha Example,9876543210,${daysAgo(9)},New,Facebook Ads,m1,`,
  `S-2,Ravi Example,9876543211,${daysAgo(8)},Site visit done,Facebook Ads,m1,`,
  `S-3,Mira Example,9876543212,${daysAgo(7)},Closed Won,Google Ads,,"4,50,000"`,
  `S-4,Dev Example,9876543213,${daysAgo(6)},Contacted,Walk-in,,`,
].join("\n");

const choose = (page: Page, csv: string) =>
  page.getByLabel("Leads file").setInputFiles({ name: "leads.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
const importButton = (page: Page) => page.getByRole("button", { name: "Import leads" });

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage();
  await signIn(page);
  const created = await page.request.post("/api/admin/clients", {
    data: { name: "Example Interiors", slug: client, timezone: "Asia/Kolkata", businessModel: "lead_gen" },
  });
  expect(created.ok()).toBe(true);
  await withSql(async (sql) => {
    await sql`insert into ${sql(`c_${client}`)}.campaigns (platform, campaign_id, name, status)
      values ('meta', 'm1', 'Kitchen enquiries', 'live')`;
    await sql`insert into ${sql(`c_${client}`)}.ad_daily
      (platform, campaign_id, ad_id, date, spend_paise, impressions, clicks, platform_orders, platform_revenue_paise, platform_leads)
      values ('meta', 'm1', 'a1', ${daysAgo(8)}, 600000, 1000, 40, 0, 0, 5)`;
  });
  await page.close();
});

test.afterAll(async ({ browser }) => {
  const page = await browser.newPage();
  await signIn(page);
  expect((await page.request.patch(`/api/admin/clients/${client}`, { data: { active: false } })).ok()).toBe(true);
  await page.close();
});

test("a lead client has Leads in its menu and no store screens", async ({ page }) => {
  await signIn(page);
  await page.goto(leads);
  await expect(page.getByRole("heading", { name: "No leads yet" })).toBeVisible();
  const menu = page.getByRole("navigation", { name: "Main navigation" });
  await expect(menu.getByRole("link", { name: "Leads" })).toHaveAttribute("aria-current", "page");
  await expect(menu.getByRole("link", { name: "Products" })).toHaveCount(0);
  await expect(menu.getByRole("link", { name: "Marketplaces" })).toHaveCount(0);
  await page.goto(`/c/${client}/products`);
  await expect(page).toHaveURL(new RegExp(`/c/${client}$`));
});

test("a store client has no Leads screen and cannot receive leads", async ({ page }) => {
  await signIn(page);
  await expect(page.getByRole("link", { name: "Leads" })).toHaveCount(0);
  await page.goto("/c/demo_home_textiles/leads");
  await expect(page).toHaveURL(/\/c\/demo_home_textiles$/);
  const refused = await page.request.post("/api/c/demo_home_textiles/lead-imports", { data: { csv: FILE } });
  expect(refused.status()).toBe(404);
});

test("importing a CRM export asks about new stages, then shows what each lead cost", async ({ page }) => {
  await signIn(page);
  await page.goto(`${leads}/import`);
  await importButton(page).click();
  await expect(page.getByText("Choose the CSV file exported from the CRM.")).toBeVisible();

  await choose(page, `${HEADER}\nS-1,Asha Example,9876543210,31-31-2026,New,,,`);
  await importButton(page).click();
  await expect(page.getByRole("list", { name: "Rejected rows" })).toContainText("Row 2: Created date is not a date");

  await choose(page, FILE);
  await importButton(page).click();
  const question = page.getByLabel("Site visit done");
  await expect(question).toBeFocused();
  await importButton(page).click();
  await expect(question).toBeFocused();
  await expect(question).toHaveAttribute("aria-invalid", "true");
  await question.selectOption("Qualified");
  await importButton(page).click();
  await expect(page.getByRole("status").filter({ hasText: "Read 4 leads: 4 added, 0 changed." })).toBeVisible();
  const history = page.getByRole("region", { name: "Past imports" });
  await expect(history.getByRole("row").filter({ hasText: "Rejected" }).nth(1)).toBeVisible();
  await page.getByRole("link", { name: "See leads" }).click();

  await page.goto(`${leads}?period=30d`);
  await expect(page.locator("dl > div")).toContainText([
    "Leads4",
    "Cost per lead₹3,000",
    "Cost per qualified lead₹6,000",
  ]);
  const channels = page.getByRole("region", { name: "By channel", exact: true });
  await expect(channels.getByRole("row").filter({ hasText: "Meta ads" })).toContainText("₹6,00052");
  await expect(page.getByRole("region", { name: "Leads with no channel" })).toContainText("Offline: walk-ins");
  await expect(page.getByRole("region", { name: "By campaign", exact: true })).toContainText("Kitchen enquiries");
  await expect(page.locator("body")).not.toContainText("98765");
  await expect(page.locator("body")).not.toContainText("Asha");
});

for (const theme of SHOT_THEMES) {
  for (const { label, width, height } of SHOT_WIDTHS) {
    test.describe(`${theme}, ${label}`, () => {
      test.use({ colorScheme: theme, viewport: { width, height } });

      test("Leads and Import leads render cleanly", async ({ page }) => {
        await signIn(page);
        const view = { theme, width, label };
        const board = { name: "leads", path: `${leads}?period=30d`, title: "Leads" };
        await checkScreen(page, { screen: board, ...view });
        const form = { name: "leads-import", path: `${leads}/import`, title: "Import leads" };
        await checkScreen(page, { screen: form, ...view });
      });
    });
  }
}

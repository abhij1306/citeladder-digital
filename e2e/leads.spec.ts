import { expect, test, type Page } from "@playwright/test";
import { checkScreen, SHOT_THEMES, SHOT_WIDTHS, signIn, withSql } from "./final-screens.ts";

const DAY_MS = 86_400_000;
const HEADER = "Lead ID,Full Name,Phone,Created Date,Lead Status,Lead Source,Campaign ID,Deal Value";
const client = `e2e_l${Date.now().toString(36).slice(-6)}`;
const leads = `/c/${client}/leads`;

const STORE_SCREENS = [
  ["Products", "products"],
  ["Marketplaces", "marketplaces"],
  ["Contacts and segments", "contacts"],
  ["Flows", "flows"],
  ["Creators", "creators"],
] as const;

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
  await page.goto("/admin");
  await page.getByRole("button", { name: "Add client" }).click();
  const dialog = page.getByRole("dialog", { name: "Add a client" });
  await expect(dialog.getByRole("radio", { name: "Online store" })).toBeChecked();
  await dialog.getByLabel("Name").fill("Example Interiors");
  await dialog.getByLabel("Client ID").fill(client);
  await dialog.getByRole("radio", { name: "Leads" }).check();
  await dialog.getByRole("button", { name: "Add client" }).click();
  await expect(dialog).toBeHidden();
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
  for (const [name, path] of STORE_SCREENS) {
    await expect(menu.getByRole("link", { name })).toHaveCount(0);
    await page.goto(`/c/${client}/${path}`);
    await expect(page).toHaveURL(new RegExp(`/c/${client}$`));
  }
  await expect(page.getByRole("heading", { name: "No leads yet" })).toBeVisible();
  await page.goto(`/c/${client}/revenue`);
  await expect(page.getByRole("heading", { name: "No leads yet" })).toBeVisible();
});

test("a store client has no Leads screen and cannot receive leads", async ({ page }) => {
  await signIn(page);
  await expect(page.getByRole("link", { name: "Leads" })).toHaveCount(0);
  await page.goto("/c/demo_home_textiles/leads");
  await expect(page).toHaveURL(/\/c\/demo_home_textiles$/);
  const refused = await page.request.post("/api/c/demo_home_textiles/lead-imports", { data: { csv: FILE } });
  expect(refused.status()).toBe(404);
});

test("an admin turns lead forms on and off, and a store cannot", async ({ page }) => {
  await signIn(page);
  await page.goto(`${leads}/import`);
  const card = page.getByRole("region", { name: "Meta and Google lead forms" });
  const toggle = card.getByRole("switch");
  await expect(toggle).not.toBeChecked();
  await expect(card).toContainText("Connect Meta or Google Ads");
  await toggle.click();
  await expect(toggle).toBeEnabled();
  await page.reload();
  await expect(toggle).toBeChecked();
  await toggle.click();
  await expect(toggle).toBeEnabled();
  await page.reload();
  await expect(toggle).not.toBeChecked();
  const refused = await page.request.patch("/api/c/demo_home_textiles/lead-forms", { data: { enabled: true } });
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

test("Home, Revenue truth and Campaigns count leads instead of orders", async ({ page }) => {
  await signIn(page);
  await page.goto(`/c/${client}?period=30d`);
  await expect(page.locator("dl > div")).toContainText(["Leads4", "Spend₹6K", "Cost per lead₹3,000", "Customers1"]);
  await expect(page.getByRole("region", { name: "Running now" })).toContainText("Kitchen enquiries2");
  await expect(page.locator("main")).not.toContainText(/order|shopify/i);

  await page.goto(`/c/${client}/revenue?period=30d`);
  await expect(page.locator("dl > div")).toContainText([
    "Leads recorded4",
    "Claimed by platforms5 leads",
    "Over-claimed (estimate)3 leads",
    "Revenue from customers₹4.5L",
  ]);
  const claims = page.getByRole("region", { name: "By channel", exact: true });
  await expect(claims.getByRole("row").filter({ hasText: "Meta ads" })).toContainText("52+150%");
  await expect(page.locator("main")).not.toContainText(/order|shopify/i);

  await page.goto(`/c/${client}/campaigns?period=30d`);
  await expect(page.getByRole("columnheader", { name: "Orders" })).toHaveCount(0);
  await expect(page.getByRole("row").filter({ hasText: "Kitchen enquiries" })).toContainText("4020");

  await page.goto(`/c/${client}/skills`);
  await expect(page.getByRole("heading", { name: "Keyword audit" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Product deep dive" })).toHaveCount(0);
});

for (const theme of SHOT_THEMES) {
  for (const { label, width, height } of SHOT_WIDTHS) {
    test.describe(`${theme}, ${label}`, () => {
      test.use({ colorScheme: theme, viewport: { width, height } });

      test("the lead screens render cleanly", async ({ page }) => {
        await signIn(page);
        const view = { theme, width, label };
        const home = { name: "lead-home", path: `/c/${client}?period=30d`, title: "Home" };
        await checkScreen(page, { screen: home, ...view });
        const truth = { name: "lead-revenue", path: `/c/${client}/revenue?period=30d`, title: "Revenue truth" };
        await checkScreen(page, { screen: truth, ...view });
        const campaigns = { name: "lead-campaigns", path: `/c/${client}/campaigns?period=30d`, title: "Campaigns" };
        await checkScreen(page, { screen: campaigns, ...view });
        const board = { name: "leads", path: `${leads}?period=30d`, title: "Leads" };
        await checkScreen(page, { screen: board, ...view });
        const form = { name: "leads-import", path: `${leads}/import`, title: "Import leads" };
        await checkScreen(page, { screen: form, ...view });
      });
    });
  }
}

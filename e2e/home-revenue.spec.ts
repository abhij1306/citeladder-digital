import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const shots = "test-results/screens/M3";
const demo = "demo_home_textiles";
const home = `/c/${demo}?period=2026-11`;
const revenue = `/c/${demo}/revenue?period=2026-11`;

async function signIn(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: /Demo Admin/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Home" })).toBeVisible();
}

async function expectNoAxeViolations(page: Page) {
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations.map((violation) => `${violation.id}: ${violation.help}`)).toEqual([]);
}

function figures(page: Page) {
  return page.locator("dl > div").evaluateAll((cards) => cards.map((card) => card.textContent ?? ""));
}

function row(page: Page, name: string) {
  const table = page.getByRole("region", { name: "By channel" });
  return table.getByRole("row").filter({ has: page.getByRole("cell", { name, exact: true }) });
}

test.describe.configure({ mode: "serial" });

test.describe("Home and Revenue truth on the demo client", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("Home shows November against October, the Actions to review, what runs and the channels", async ({ page }) => {
    await signIn(page);
    await page.goto(home);
    await expect(page.getByRole("banner").getByText("1–30 Nov 2026 · vs Oct · Sample data")).toBeVisible();
    expect(await figures(page)).toEqual([
      "Attributed revenue₹4.8LUp18%",
      "Spend₹1.26L",
      "Return on spend3.8×",
      "New contacts1,240",
    ]);
    const review = page.getByRole("region", { name: "AI found this week" });
    await expect(review).toContainText("12 to review, est. +₹68,689 a month from 4 with an estimate");
    await expect(review.locator("tbody").getByRole("row")).toHaveCount(3);
    await expect(review.locator("tbody").getByRole("row").first()).toContainText(
      /High.*Move ₹15,000 from AC blankets, summer prospecting to Shopping: knitted bed cover sets.*Revenue truth.*\+₹40,650/,
    );
    await expect(review.getByRole("link", { name: "Review all" })).toHaveAttribute("href", `/c/${demo}/actions`);

    const running = page.getByRole("region", { name: "Running now" });
    await expect(running.locator("tbody").getByRole("row")).toHaveText([
      "Google AdsShopping: knitted bed cover sets₹1.1L",
      "Meta adsAC blankets, summer prospecting₹96,000",
      "WhatsAppAbandoned checkout: WhatsApp₹71,000",
      "EmailWelcome series₹29,000",
      "SocialCushion cover styling reels₹9,000",
    ]);

    await expect(row(page, "Meta ads").getByRole("cell")).toHaveText([
      "Meta ads",
      "₹78,000",
      "4.1L reach",
      "6,200",
      "96",
      "₹2.1L",
      "2.7×",
      "Meta Marketing API",
    ]);
    await expect(row(page, "WhatsApp")).toContainText(/₹6,400\s*5,200 sent\s*1,900\s*31\s*₹71,000\s*11\.1×/);
    await expect(row(page, "Email")).toContainText(/18,400 sent\s*1,050\s*22\s*₹48,000/);
    await expect(row(page, "Social, organic")).toContainText(/62K reach\s*840\s*4\s*₹9,000/);
    await expect(row(page, "AI answers")).toContainText("Named in 12% of answers");

    const segments = page.getByRole("region", { name: "Segments" });
    await expect(segments.getByRole("listitem")).toHaveCount(5);
    await expect(segments.getByRole("link", { name: "Send to Baby product buyers" })).toHaveAttribute(
      "href",
      `/c/${demo}/campaigns`,
    );
    await expectNoAxeViolations(page);
    await page.screenshot({ path: `${shots}/home-light.png`, fullPage: true });
    await page.getByRole("button", { name: "About Attributed revenue" }).focus();
    await expect(page.getByRole("tooltip")).toContainText("214 orders matched to a campaign by UTM or coupon");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("tooltip")).toBeHidden();
  });

  test("Revenue truth compares Shopify with platform claims", async ({ page }) => {
    await signIn(page);
    await page.goto(revenue);
    await expect(page.getByRole("heading", { level: 1, name: "Revenue truth" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Revenue truth" })).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("banner").getByText("1–30 Nov 2026 · 7-day click window · Sample data")).toBeVisible();
    const summary = page.getByRole("complementary", { name: "AI summary" });
    await expect(summary).toContainText("Revenue truth check");
    await expect(summary).toContainText("Meta claims 58 orders for AC blankets, summer prospecting");
    await expect(summary.getByRole("link", { name: "Review Action" })).toHaveAttribute(
      "href",
      new RegExp(`/c/${demo}/actions/[0-9a-f-]{36}$`),
    );
    expect(await figures(page)).toEqual([
      "Shopify revenue₹9.6L",
      "Matched to a campaign₹4.8L",
      "Claimed by platforms₹6.1L",
      "Over-claimed (estimate)38 orders",
    ]);
    const chart = page
      .locator("section")
      .filter({ has: page.getByRole("heading", { name: "Claimed vs matched revenue" }) });
    await expect(chart).toContainText("Meta ads claimed ₹2.9L, ₹2.1L matched.");
    await expect(chart).toContainText(/Platform claim\s*₹6\.1L/);
    await expect(chart).toContainText(/Matched to Shopify\s*₹4\.8L/);

    const unmatched = page.getByRole("region", { name: "Orders with no campaign" });
    await expect(unmatched).toContainText("188 orders · ₹4.8L");
    await expect(unmatched.getByRole("listitem")).toHaveText([
      "Direct and brand search96₹2.3L",
      "Organic search52₹1.3L",
      "Other referrals31₹96K",
      "AI assistants (ChatGPT, Perplexity)9₹24K",
    ]);

    await expect(row(page, "Meta ads").getByRole("cell")).toHaveText(["Meta ads", "168", "96", "38", "+75%"]);
    await expect(row(page, "Google Ads").getByRole("cell")).toHaveText(["Google Ads", "82", "61", "38", "+34%"]);
    await expect(row(page, "WhatsApp").getByRole("cell")).toHaveText(["WhatsApp", "31", "31", "—not applicable", "0%"]);
    await expect(row(page, "Social, organic").getByRole("cell")).toHaveText([
      "Social, organic",
      "—not measured",
      "4",
      "—not applicable",
      "—not measured",
    ]);
    await expectNoAxeViolations(page);
    await page.screenshot({ path: `${shots}/revenue-light.png`, fullPage: true });
  });

  test("the screen APIs return the same numbers and refuse bad input", async ({ page }) => {
    await signIn(page);
    const homeResponse = await page.request.get(`/api/c/${demo}/home?period=2026-11`);
    expect(homeResponse.status()).toBe(200);
    const homeBody = await homeResponse.json();
    expect(homeBody).toMatchObject({
      period: { from: "2026-11-01", to: "2026-11-30" },
      data: { hasOrders: true, kpis: { matchedOrders: 214, newContacts: 1240 }, review: { open: 12 } },
    });
    const truth = await page.request.get(`/api/c/${demo}/revenue?period=2026-11`);
    expect(await truth.json()).toMatchObject({ data: { totals: { shopifyOrders: 402, overClaimedOrders: 38 } } });
    expect((await page.request.get(`/api/c/${demo}/home?period=November`)).status()).toBe(400);
    expect((await page.request.get(`/api/c/${demo}/revenue?period=2099-01`)).status()).toBe(400);
    expect((await page.request.get("/api/c/no_such_client/revenue")).status()).toBe(404);
  });
});

test.describe("Home and Revenue truth in the dark theme", () => {
  test.use({ colorScheme: "dark", viewport: { width: 1440, height: 900 } });

  test("render with no axe violations", async ({ page }) => {
    await signIn(page);
    await page.goto(home);
    await expect(row(page, "Meta ads")).toBeVisible();
    await expectNoAxeViolations(page);
    await page.screenshot({ path: `${shots}/home-dark.png`, fullPage: true });
    await page.goto(revenue);
    await expect(row(page, "Meta ads")).toBeVisible();
    await expectNoAxeViolations(page);
    await page.screenshot({ path: `${shots}/revenue-dark.png`, fullPage: true });
  });
});

test("the dates menu changes the period and the choice follows between screens", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  await page.goto(`${home}&channel=amazon`);
  await page.getByRole("button", { name: "Dates: November" }).click();
  const menu = await new AxeBuilder({ page }).include("[role=menu]").analyze();
  expect(menu.violations.map((violation) => `${violation.id}: ${violation.help}`)).toEqual([]);
  await page.getByRole("menuitem", { name: "Last 7 days" }).click();
  await expect(page.getByRole("button", { name: "Dates: Last 7 days" })).toBeVisible();
  await expect(page).toHaveURL(/channel=amazon&period=7d/);
  const nav = page.getByRole("navigation", { name: "Main navigation" });
  await nav.getByRole("link", { name: "Campaigns" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Campaigns" })).toBeVisible();
  await page.getByRole("button", { name: "Dates: Last 7 days" }).click();
  await expect(page.getByRole("menuitem", { name: "Last 7 days" })).toHaveAttribute("aria-current", "page");
  await page.getByRole("menuitem", { name: "Last 30 days" }).click();
  await expect(page).toHaveURL(/campaigns\?period=30d/);
  await nav.getByRole("link", { name: "Revenue truth" }).click();
  await expect(page.getByRole("button", { name: "Dates: Last 30 days" })).toBeVisible();
  expect((await page.request.get(`/api/c/${demo}/home?period=7d`)).status()).toBe(200);
});

test("All clients lists the demo client with its numbers and opens it on the same dates", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  await page.goto("/clients?period=2026-11");
  const demoRow = page.getByRole("row").filter({ hasText: "Demo Home Textiles" });
  await expect(demoRow).toContainText(/high priority.*₹4\.8L.*18%.*₹1\.26L.*3\.8×.*30 Nov 2026/);
  await expectNoAxeViolations(page);
  await demoRow.getByRole("link", { name: "Demo Home Textiles" }).click();
  await expect(page).toHaveURL(/demo_home_textiles\?period=2026-11/);
});

test("a client with no orders sees the setup steps on Home and an empty state on Revenue truth", async ({ page }) => {
  await signIn(page);
  const id = `e2e_h${Date.now().toString(36).slice(-6)}`;
  const created = await page.request.post("/api/admin/clients", {
    data: { name: `E2E home ${id}`, slug: id, timezone: "Asia/Kolkata" },
  });
  expect(created.ok()).toBe(true);
  await page.goto(`/c/${id}`);
  await expect(page.getByRole("heading", { name: "Connect accounts" })).toBeVisible();
  await expect(page.locator("dl")).toHaveCount(0);
  await expectNoAxeViolations(page);
  await page.screenshot({ path: `${shots}/home-empty-light.png` });
  await page.goto(`/c/${id}/revenue`);
  await expect(page.getByRole("heading", { name: "No orders yet" })).toBeVisible();
  await expect(page.getByRole("complementary", { name: "AI summary" })).toHaveCount(0);
  await expectNoAxeViolations(page);
  const archived = await page.request.patch(`/api/admin/clients/${id}`, { data: { active: false } });
  expect(archived.ok()).toBe(true);
});

for (const width of [390, 320]) {
  test(`Home and Revenue truth never scroll the window sideways at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await signIn(page);
    for (const path of [home, revenue]) {
      await page.goto(path);
      await expect(row(page, "Meta ads")).toBeAttached();
      const overflow = await page.evaluate(
        "document.documentElement.scrollWidth - document.documentElement.clientWidth",
      );
      expect(overflow).toBe(0);
    }
  });
}

import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const shots = "test-results/screens/M4";
const demo = "demo_home_textiles";
const board = `/c/${demo}/campaigns?week=2026-11-30&period=2026-11`;
const WEEK_CARD = /^(This week|Week)$/;

async function signIn(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: /Demo Admin/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Home" })).toBeVisible();
}

async function expectNoAxeViolations(page: Page) {
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations.map((violation) => `${violation.id}: ${violation.help}`)).toEqual([]);
}

function row(page: Page, name: string) {
  return page.getByRole("row").filter({ has: page.getByRole("cell", { name, exact: true }) });
}

test.describe.configure({ mode: "serial" });

test.describe("campaigns on the demo client", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("shows channel tabs, a week's calendar and November numbers", async ({ page }) => {
    await signIn(page);
    await page.goto(board);
    await expect(page.getByRole("heading", { level: 1, name: "Campaigns" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Campaigns" })).toHaveAttribute("aria-current", "page");
    const tabs = page.getByRole("tablist", { name: "Channels" });
    await expect(tabs.getByRole("tab")).toHaveText(["All (12)", "Ads (6)", "Email (3)", "WhatsApp (2)", "Social (1)"]);

    const week = page.getByRole("region", { name: WEEK_CARD });
    await expect(week).toContainText("30 Nov – 6 Dec 2026");
    const days = week.getByRole("listitem");
    await expect(days).toHaveCount(7);
    await expect(days.nth(0)).toContainText("Mon 30SocialReel: cushion cover styling");
    await expect(days.nth(1)).toContainText("Tue 1EmailBaby gift sets launch");
    await expect(days.nth(2)).toContainText("Wed 2WhatsAppWinter throws, repeat buyers");
    await expect(days.nth(3)).toContainText("Thu 3SocialCarousel: bed cover sets");
    await expect(days.nth(5)).toContainText("Sat 5EmailWeekend sale reminder");
    await expect(days.nth(6)).toHaveText("Sun 6");

    const table = page.getByRole("region", { name: "All campaigns" });
    await expect(table).toContainText("1–30 Nov 2026");
    await expect(row(page, "AC blankets, summer prospecting").getByRole("cell")).toHaveText([
      "AC blankets, summer prospecting",
      "Meta ads",
      "Live",
      "—not set",
      "₹38,000",
      "3,400",
      "41",
      "₹96,000",
      "",
    ]);
    await expect(row(page, "Shopping: knitted bed cover sets")).toContainText("₹1.1L");
    await expect(row(page, "ZOLA king set, retargeting")).toContainText(/Meta ads\s*Live/);
    await expect(row(page, "Diwali gifting")).toContainText(/Paused.*₹40,000\s*2,800\s*55\s*₹1.14L/);
    await expect(row(page, "Cushion cover styling reels")).toContainText(/Instagram, Pinterest.*840\s*4\s*₹9,000/);
    await expect(row(page, "Welcome series")).toContainText(/600\s*14\s*₹29,000/);
    await expect(row(page, "Baby gift sets launch")).toContainText(/Scheduled\s*Baby product buyers/);
    await expectNoAxeViolations(page);
    await page.screenshot({ path: `${shots}/campaigns-light.png`, fullPage: true });
  });

  test("filters by channel with the keyboard and keeps email writes behind Listmonk", async ({ page }) => {
    await signIn(page);
    await page.goto(board);
    await expect(async () => {
      await page.getByRole("tab", { name: "All (12)" }).focus();
      await page.keyboard.press("ArrowRight");
      await expect(page.getByRole("tab").nth(1)).toBeFocused({ timeout: 1_000 });
      await page.keyboard.press("ArrowRight");
      await expect(page.getByRole("tab", { name: "Email (3)" })).toHaveAttribute("aria-selected", "true", {
        timeout: 1_000,
      });
    }).toPass();
    const table = page.getByRole("region", { name: "Email campaigns" });
    await expect(table.getByRole("row")).toHaveCount(4);
    await expect(page.getByRole("region", { name: WEEK_CARD })).not.toContainText("WhatsApp");

    await page.getByRole("button", { name: "More for Baby gift sets launch" }).click();
    const menu = page.getByRole("menu");
    await expect(menu).toContainText("Connect Listmonk to change this campaign");
    await expect(menu.getByRole("menuitem", { name: "Schedule…" })).toHaveAttribute("aria-disabled", "true");
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    await expect(page.getByRole("button", { name: "More for Baby gift sets launch" })).toBeFocused();

    const response = await page.request.post(`/api/c/${demo}/campaigns/email%3Aemail_baby_gift_launch/pause`, {
      data: { key: randomUUID() },
    });
    expect(response.status()).toBe(200);
    expect(await response.json()).toEqual({ outcome: { kind: "not_connected" } });
    const invalid = await page.request.post(`/api/c/${demo}/campaigns/email:email_baby_gift_launch/test`, {
      data: { to: ["not an email"], key: randomUUID() },
    });
    expect(invalid.status()).toBe(400);
    await page.goto("/admin");
    await page.getByRole("tab", { name: "Audit log" }).click();
    await expect(page.getByRole("row").filter({ hasText: "campaign.pause" }).first()).toContainText(
      `campaign:${demo}:email:email_baby_gift_launch`,
    );
  });

  test("moves between weeks", async ({ page }) => {
    await signIn(page);
    await page.goto(board);
    await page.getByRole("link", { name: "Next week" }).click();
    await expect(page.getByRole("region", { name: /week/i }).first()).toContainText("7–13 Dec 2026");
    await expect(page.getByText("Nothing is scheduled this week.").first()).toBeVisible();
    await page.goto(`/c/${demo}/campaigns?week=2027-06-07&period=2026-11`);
    await expect(page.getByRole("button", { name: /^Next week/ }).first()).toBeDisabled();
  });
});

test.describe("campaigns in the dark theme", () => {
  test.use({ colorScheme: "dark", viewport: { width: 1440, height: 900 } });

  test("renders with no axe violations", async ({ page }) => {
    await signIn(page);
    await page.goto(board);
    await expect(row(page, "AC blankets, summer prospecting")).toBeVisible();
    await expectNoAxeViolations(page);
    await page.screenshot({ path: `${shots}/campaigns-dark.png`, fullPage: true });
  });
});

test("a client with no engines synced sees one empty state", async ({ page }) => {
  await signIn(page);
  const id = `e2e_c${Date.now().toString(36).slice(-6)}`;
  const created = await page.request.post("/api/admin/clients", {
    data: { name: `E2E campaigns ${id}`, slug: id, timezone: "Asia/Kolkata" },
  });
  expect(created.ok()).toBe(true);
  await page.goto(`/c/${id}/campaigns`);
  await expect(page.getByRole("heading", { name: "No campaigns yet" })).toBeVisible();
  await expect(page.getByRole("tablist")).toHaveCount(0);
  await expectNoAxeViolations(page);
  await page.screenshot({ path: `${shots}/campaigns-empty-light.png` });
  const archived = await page.request.patch(`/api/admin/clients/${id}`, { data: { active: false } });
  expect(archived.ok()).toBe(true);
});

for (const width of [390, 320]) {
  test(`campaigns never scroll the window sideways at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await signIn(page);
    await page.goto(board);
    await expect(row(page, "Diwali gifting")).toBeAttached();
    const overflow = await page.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth");
    expect(overflow).toBe(0);
  });
}

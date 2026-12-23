import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { DEMO, signIn, withSql } from "./final-screens.ts";

const goals = `/c/${DEMO}/goals`;
const FAR_MONTH = 3;

function monthAhead(months: number): string {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + months, 1)).toISOString().slice(0, 7);
}

async function expectNoAxeViolations(page: Page) {
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations.map((violation) => violation.id)).toEqual([]);
}

test.describe("Goals on the demo client", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("compare a full month with its goals and list earlier months", async ({ page }) => {
    await signIn(page);
    await page.getByRole("link", { name: "Goals and plan" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Goals and plan" })).toBeVisible();
    await expect(page.getByRole("banner")).toContainText("November 2026 · full month");
    await expect(page.getByRole("region", { name: "Store sales" })).toContainText("₹9.6L of ₹10L");
    await expect(page.getByRole("region", { name: "Store sales" })).toContainText("Missed");
    await expect(page.getByRole("region", { name: "Marketing sales" })).toContainText("Met");
    await expect(page.getByRole("region", { name: "Cost per order" })).toContainText("₹591 of at most ₹650");
    const october = page.getByRole("region", { name: "Earlier months" }).getByRole("row", { name: /October 2026/ });
    await expect(october).toContainText("₹4.1L of ₹4.0L");
  });

  test("a goal can be set for a coming month, refuses words and shows no made-up result", async ({ page }) => {
    const month = monthAhead(FAR_MONTH);
    await withSql((sql) => sql`delete from core.goals where client_id = ${DEMO} and month = ${`${month}-01`}`);
    await signIn(page);
    await page.goto(`${goals}?month=${month}`);
    await page.getByRole("button", { name: "Set goals" }).click();
    const sales = page.getByLabel("Store sales (₹)");
    await sales.fill("ten lakh");
    await page.getByRole("button", { name: "Save goals" }).click();
    await expect(sales).toHaveAttribute("aria-invalid", "true");
    await expect(sales).toBeFocused();
    await sales.fill("12,00,000");
    await page.getByRole("button", { name: "Save goals" }).click();
    const card = page.getByRole("region", { name: "Store sales" });
    await expect(card).toContainText("not measured of ₹12L");
    await expect(card).toContainText("No data for this month yet");
    await expect(page).toHaveTitle(/Goals and plan/);
    await expectNoAxeViolations(page);
    await withSql((sql) => sql`delete from core.goals where client_id = ${DEMO} and month = ${`${month}-01`}`);
  });

  test("the growth plan takes other work and an Action, follows both and lets go of them", async ({ page }) => {
    const title = "Festive landing page";
    const plan = page.getByRole("region", { name: "Growth plan", exact: true });
    const clear = () =>
      withSql((sql) => sql`delete from core.plan_items where client_id = ${DEMO} and title = ${title}`);
    await clear();
    await signIn(page);
    await page.goto(goals);
    const sale = plan.getByRole("row", { name: /Winter blanket sale/ });
    await expect(sale).toContainText("Sent on 14 Nov to past buyers who opted in.");
    await expect(sale).toContainText("Done");
    await expect(plan.getByRole("link", { name: /Move ₹15,000 from/ })).toBeVisible();

    await plan.getByRole("button", { name: "Add to plan" }).click();
    await page.getByLabel("Other work").check();
    await page.getByRole("dialog").getByRole("button", { name: "Add to plan" }).click();
    await expect(page.getByLabel("Work", { exact: true })).toBeFocused();
    await page.getByLabel("Work", { exact: true }).fill(title);
    await page.getByLabel("Goal it helps").selectOption({ label: "Marketing sales" });
    await page.getByRole("dialog").getByRole("button", { name: "Add to plan" }).click();
    const added = plan.getByRole("row", { name: title });
    await expect(added).toContainText("Planned");

    await page.getByRole("button", { name: `More for ${title}` }).click();
    await page.getByRole("menuitem", { name: "Edit" }).click();
    await page.getByLabel("Status").selectOption({ label: "Done" });
    await page.getByLabel(/^Result/).fill("Live on 20 Dec");
    await expectNoAxeViolations(page);
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(added).toContainText("Live on 20 Dec");
    await expect(added).toContainText("Done");

    await page.getByRole("button", { name: `More for ${title}` }).click();
    await page.getByRole("menuitem", { name: "Remove from plan" }).click();
    await page.getByRole("button", { name: "Remove", exact: true }).click();
    await expect(added).toHaveCount(0);
    await clear();
  });
});

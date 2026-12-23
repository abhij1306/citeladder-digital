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
    await page.getByLabel("Finished on").fill("");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByLabel("Finished on")).toBeFocused();
    await page.getByLabel("Finished on").fill("2026-12-20");
    await page.getByLabel(/^Result/).fill("Live on 20 Dec");
    await expectNoAxeViolations(page);
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(added).toContainText("Live on 20 Dec");
    await expect(added).toContainText("Done");

    await page.getByRole("button", { name: `More for ${title}` }).click();
    await page.getByRole("menuitem", { name: "Remove from plan" }).click();
    await page.getByRole("button", { name: "Remove", exact: true }).click();
    await expect(added).toHaveCount(0);
    await expect(plan.getByRole("button", { name: "Add to plan" })).toBeFocused();
    await clear();
  });

  test("an Action joins the plan, can be edited there and outlives its plan item", async ({ page }) => {
    const plan = page.getByRole("region", { name: "Growth plan", exact: true });
    const [action] = await withSql(
      (sql) => sql<{ id: string; title: string }[]>`
        select a.id, a.title from core.actions a
        left join core.plan_items p on p.client_id = a.client_id and p.action_id = a.id
        where a.client_id = ${DEMO} and a.status = 'to_review' and p.id is null
        order by a.created_at limit 1`,
    );
    if (action === undefined) throw new Error("The demo client has no Action outside the plan");
    const linked = plan.getByRole("row").filter({ has: page.locator(`a[href$="/actions/${action.id}"]`) });
    await signIn(page);
    await page.goto(goals);
    await plan.getByRole("button", { name: "Add to plan" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Add to plan" }).click();
    await expect(dialog.getByLabel("Action", { exact: true })).toBeFocused();
    await dialog.getByLabel("Action", { exact: true }).selectOption(action.id);
    await dialog.getByRole("button", { name: "Add to plan" }).click();
    await expect(linked).toContainText("not measured");

    await linked.getByRole("button", { name: /^More for/ }).click();
    await page.getByRole("menuitem", { name: "Edit" }).click();
    await dialog.getByLabel(/^Why/).fill("Frees money for the sale");
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(linked).toContainText("Frees money for the sale");

    await linked.getByRole("button", { name: /^More for/ }).click();
    await page.getByRole("menuitem", { name: "Remove from plan" }).click();
    await dialog.getByRole("button", { name: "Remove", exact: true }).click();
    await expect(linked).toHaveCount(0);
    const [kept] = await withSql((sql) => sql`select status from core.actions where id = ${action.id}`);
    expect(kept).toMatchObject({ status: "to_review" });
  });
});

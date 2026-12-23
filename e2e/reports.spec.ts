import { readFile } from "node:fs/promises";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { DEMO, signIn, withSql } from "./final-screens.ts";

const MONTH = "2026-11";
const LOGO = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

async function expectNoAxeViolations(page: Page) {
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations.map((violation) => violation.id)).toEqual([]);
}

const clear = () =>
  withSql(async (sql) => {
    await sql`delete from core.client_reports where client_id = ${DEMO}`;
    await sql`delete from core.agency_profile`;
  });

test.describe("Client reports on the demo client", () => {
  test.use({ viewport: { width: 1440, height: 900 }, timezoneId: "Asia/Kolkata" });
  test.beforeEach(clear);
  test.afterEach(clear);

  test("the agency's details are saved, then a month becomes an edited PDF", async ({ page }) => {
    await signIn(page);
    await page.goto(`/c/${DEMO}`);
    await page.getByRole("link", { name: "Reports", exact: true }).last().click();
    await expect(page.getByText("No reports yet")).toBeVisible();
    await expectNoAxeViolations(page);
    await page.getByRole("link", { name: "Add them in Admin" }).click();

    const agency = page.getByRole("region", { name: "Agency" });
    await agency.getByLabel("Name").fill("Northlight");
    await agency.getByLabel("Logo (optional)").setInputFiles({
      name: "logo.png",
      mimeType: "image/png",
      buffer: Buffer.from("not a picture"),
    });
    await agency.getByRole("button", { name: "Save" }).click();
    await expect(agency.getByText(/Choose a PNG or JPEG/)).toBeVisible();
    await agency.getByLabel("Logo (optional)").setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: LOGO });
    await agency.getByRole("button", { name: "Save" }).click();
    await expect(agency.getByRole("img", { name: "Current logo" })).toBeVisible();
    await agency.getByLabel("Remove it").check();
    await agency
      .getByLabel("New logo (optional)")
      .setInputFiles({ name: "b.png", mimeType: "image/png", buffer: LOGO });
    await agency.getByRole("button", { name: "Save" }).click();
    await expect(agency.getByLabel("Keep this logo")).toBeChecked();
    await expect(agency.getByText(/^Saved\./)).toBeVisible();
    await expect(page).toHaveTitle(/\S/);
    await expectNoAxeViolations(page);

    await page.goto(`/c/${DEMO}/reports`);
    await page.getByRole("button", { name: "Create report" }).click();
    await page.getByLabel("Month", { exact: true }).selectOption(MONTH);
    await page.getByRole("dialog").getByRole("button", { name: "Create report" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Report for November 2026" })).toBeVisible();
    const summary = page.getByLabel("Summary");
    await expect(summary).toHaveValue(/^In November 2026, store sales came to ₹9\.6L, up 18% on October 2026\./);
    await expect(page.getByRole("row").filter({ hasText: "Marketing sales" })).toContainText("₹4.8L");
    await expect(page).toHaveTitle(/Report/);
    await expectNoAxeViolations(page);

    await summary.fill("A great month 🎉");
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText(/without emoji/)).toBeVisible();
    await summary.fill("A great month.");
    await page.getByLabel("Winter blanket sale on email and WhatsApp").uncheck();
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText(/Not saved yet/)).toHaveCount(0);
    await page.reload();
    await expect(summary).toHaveValue("A great month.");
    await expect(page.getByLabel("Winter blanket sale on email and WhatsApp")).not.toBeChecked();

    const downloading = page.waitForEvent("download");
    await page.getByRole("link", { name: "Download PDF" }).click();
    const file = await downloading;
    expect(file.suggestedFilename()).toBe(`demo-home-textiles-report-${MONTH}.pdf`);
    expect((await readFile(await file.path())).subarray(0, 5).toString()).toBe("%PDF-");

    await page.getByRole("button", { name: "More for this report" }).click();
    await page.getByRole("menuitem", { name: "Refresh numbers" }).click();
    await page.getByRole("button", { name: "Refresh numbers" }).click();
    await expect(page.getByText(/so it was kept/)).toBeVisible();
    await page.getByRole("button", { name: "Close" }).last().click();
    await page.getByRole("button", { name: "More for this report" }).click();
    await page.getByRole("menuitem", { name: "Delete report" }).click();
    await page.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(page.getByText("No reports yet")).toBeVisible();
  });

  test("a report's PDF is refused to a signed-out visitor and under another client", async ({ page, request }) => {
    const pdf = (client: string) => `/api/c/${client}/reports/${MONTH}/pdf`;
    expect((await request.get(pdf(DEMO))).status()).toBe(401);
    await signIn(page);
    await page.goto(`/c/${DEMO}/reports`);
    await page.getByRole("button", { name: "Create report" }).click();
    await page.getByLabel("Month", { exact: true }).selectOption(MONTH);
    await page.getByRole("dialog").getByRole("button", { name: "Create report" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Report for November 2026" })).toBeVisible();
    expect((await page.request.get(pdf(DEMO))).status()).toBe(200);

    const other = `e2e_r${Date.now().toString(36).slice(-6)}`;
    const created = await page.request.post("/api/admin/clients", {
      data: { name: `E2E reports ${other}`, slug: other, timezone: "Asia/Kolkata" },
    });
    expect(created.ok()).toBe(true);
    await page.goto(`/c/${other}`);
    await page.getByRole("link", { name: "Reports", exact: true }).last().click();
    await expect(page.getByText("No reports yet")).toBeVisible();
    expect((await page.request.get(pdf(other))).status()).toBe(404);
    const archived = await page.request.patch(`/api/admin/clients/${other}`, { data: { active: false } });
    expect(archived.ok()).toBe(true);
  });
});

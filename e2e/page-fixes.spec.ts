import { expect, test } from "@playwright/test";
import { DEMO, signIn } from "./final-screens.ts";

const audits = `/c/${DEMO}/conversion/audits`;

test("a page problem goes to Actions for approval and can be sent again after a decline", async ({ page }) => {
  await signIn(page);
  await page.goto(audits);
  await page.getByRole("link", { name: "/pages/festive-bedding" }).click();
  const finding = page.getByRole("listitem").filter({ hasText: "The page can jump while images load" });
  await finding.getByRole("button", { name: /Send for approval/ }).click();
  await finding.getByRole("link", { name: "Waiting for approval" }).click();
  await expect(page.getByRole("heading", { level: 1, name: /^Fix a landing page:/ })).toBeVisible();
  const main = page.getByRole("main");
  await expect(main).toContainText("Sent for approval from a page check");
  await expect(main).toContainText("1 of 1 images have no width and height set.");
  await expect(main).toContainText("Landing page conversion");
  const actionId = new URL(page.url()).pathname.split("/").at(-1) ?? "";
  const declined = await page.request.post(`/api/actions/${actionId}/decline`, {
    data: { reason: "Already done or planned" },
  });
  expect(declined.ok()).toBe(true);
  await page.goto(audits);
  await page.getByRole("link", { name: "/pages/festive-bedding" }).click();
  await finding.getByRole("button", { name: /Send for approval/ }).click();
  await finding.getByRole("link", { name: "Waiting for approval" }).click();
  await expect(page.getByRole("heading", { level: 1, name: /^Fix a landing page:/ })).toBeVisible();
  expect(new URL(page.url()).pathname).not.toContain(actionId);
});

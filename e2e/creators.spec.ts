import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { DEMO, signIn, withSql } from "./final-screens.ts";

const shots = "test-results/screens/creators";
const PIXEL = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

async function expectNoAxeViolations(page: Page) {
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations.map((violation) => `${violation.id}: ${violation.help}`)).toEqual([]);
}

async function settled(page: Page) {
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await page.waitForFunction(
    "document.getAnimations().every((animation) => animation.timeline !== document.timeline || animation.playState !== 'running' || animation.effect?.getTiming().iterations === Infinity)",
  );
  return dialog;
}

test.describe.configure({ mode: "serial" });

test.describe("Creators on the demo client", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("shows cost, code sales with their limit, and what needs attention", async ({ page }) => {
    await signIn(page);
    await page.getByRole("link", { name: "Creators" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Creators" })).toBeVisible();
    await expect(page.getByRole("banner")).toContainText("All campaigns to date · Sample data");
    const needs = page.getByRole("region", { name: "Needs attention" });
    await expect(needs).toContainText("Farah N: the story was due");
    await expect(needs).toContainText("Dev S: approve the photo");
    await expect(needs).toContainText("Farah N: ad rights for the post end");
    const list = page.getByRole("region", { name: "Creator list" });
    await expect(list.getByRole("row", { name: /Meera K/ })).toContainText("₹21,200");
    await expect(
      list
        .getByRole("row", { name: /Meera K/ })
        .getByRole("cell")
        .nth(6),
    ).toHaveText("17");
    await expect(
      list
        .getByRole("row", { name: /Farah N/ })
        .getByRole("cell")
        .nth(6),
    ).toHaveText("0");
    await expect(list.getByRole("row", { name: /Dev S/ }).getByRole("cell").nth(6)).toContainText("not set");
    await expect(page.getByText("Code sales are only the part we can count")).toBeVisible();
    await expectNoAxeViolations(page);
    await page.screenshot({ path: `${shots}/creators.png`, fullPage: true });

    await page.getByRole("link", { name: "Festive bedroom makeover" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Festive bedroom makeover" })).toBeVisible();
    const post = page.getByRole("button", { name: "Post from Meera K" });
    await post.click();
    const drawer = await settled(page);
    await expect(drawer).toContainText("Ads until");
    await expect(drawer.getByRole("img", { name: "Post from Meera K" })).toHaveJSProperty("complete", true);
    await expectNoAxeViolations(page);
    await page.screenshot({ path: `${shots}/deliverable.png` });
  });
});

test("books a creator, reviews the content and records ad rights", async ({ page }) => {
  test.setTimeout(120_000);
  await signIn(page);
  const id = `e2e_r${Date.now().toString(36).slice(-6)}`;
  const created = await page.request.post("/api/admin/clients", {
    data: { name: `E2E creators ${id}`, slug: id, timezone: "Asia/Kolkata" },
  });
  expect(created.ok()).toBe(true);
  try {
    await page.goto(`/c/${id}/creators`);
    await expect(page.getByRole("heading", { name: "No creators yet" })).toBeVisible();
    await expectNoAxeViolations(page);

    await page.getByRole("button", { name: "Add creator" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Add creator" }).click();
    await expect(dialog.getByLabel("Name")).toBeFocused();
    await expect(dialog).toContainText("Enter the creator's name.");
    await dialog.getByLabel("Name").fill("Asha P");
    await dialog.getByLabel("Handle").fill("@asha.p");
    await dialog.getByLabel("Followers (optional)").fill("12,500");
    await settled(page);
    await expectNoAxeViolations(page);
    await dialog.getByRole("button", { name: "Add creator" }).click();
    await expect(dialog).toHaveCount(0);

    await page.getByRole("button", { name: "Add contact details for Asha P" }).click();
    await dialog.getByRole("button", { name: "Save details" }).click();
    await expect(dialog.getByRole("alert")).toHaveText("Enter an email or a phone number.");
    await dialog.getByLabel("Email").fill("asha@example.com");
    await dialog.getByRole("button", { name: "Save details" }).click();
    await dialog.getByRole("button", { name: "Show details" }).click();
    await expect(dialog).toContainText("asha@example.com");
    await expectNoAxeViolations(page);
    await dialog.getByRole("button", { name: "Erase details" }).click();
    await expect(dialog).toContainText("This erases the email and phone for good.");
    await expectNoAxeViolations(page);
    await dialog.getByRole("button", { name: "Keep" }).click();
    await page.keyboard.press("Escape");
    const stored = await withSql(
      (sql) => sql<{ contact: string; views: number }[]>`
        select contact_sealed as contact, (select count(*)::int from core.audit_log
          where verb = 'creator.contact_view' and target like ${`creator:${id}:%`}) as views
        from core.creators where client_id = ${id}`,
    );
    expect(stored[0]?.contact).not.toContain("asha");
    expect(stored[0]?.views).toBe(1);

    await page.getByRole("button", { name: "New campaign" }).click();
    await dialog.getByLabel("Name").fill("Monsoon looks");
    await dialog.getByLabel("Brief").fill("Show one room before and after.");
    await dialog.getByLabel("Starts").fill("2026-12-01");
    await dialog.getByLabel("Ends").fill("2026-11-01");
    await dialog.getByRole("button", { name: "Create campaign" }).click();
    await expect(dialog).toContainText("Choose an end date on or after the start date.");
    await dialog.getByLabel("Ends").fill("2026-12-31");
    await dialog.getByRole("button", { name: "Create campaign" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Monsoon looks" })).toBeVisible();

    const script = page.getByRole("region", { name: "Video script" });
    await script.getByRole("button", { name: "Write script with AI" }).click();
    await expect(script.getByRole("region", { name: "Openings to try" }).getByRole("listitem")).toHaveCount(3);
    await expect(script).toContainText("No past ads had enough views to learn from.");
    await expect(script.getByRole("button", { name: "Write a new script" })).toBeVisible();
    await expectNoAxeViolations(page);
    await page.screenshot({ path: `${shots}/script.png`, fullPage: true });

    await page.getByRole("button", { name: "Book a creator" }).click();
    await dialog.getByLabel("Creator").selectOption({ label: "Asha P, @asha.p" });
    await dialog.getByLabel("Agreed fee (₹)").fill("15,000");
    await dialog.getByLabel("Coupon code (optional)").fill("asha10");
    await dialog.getByRole("button", { name: "Book creator" }).click();
    const booking = page.getByRole("region", { name: "Booked creators" }).getByRole("row", { name: /Asha P/ });
    await expect(booking).toContainText("ASHA10");
    await expect(booking).toContainText("₹15,000");
    await expect(booking).toContainText("not connected");

    await page.getByRole("button", { name: "Add deliverable" }).click();
    await dialog.getByLabel("Due").fill("2099-01-05");
    await dialog.getByRole("button", { name: "Add deliverable" }).click();
    await page.getByRole("button", { name: "Reel from Asha P" }).click();
    await dialog.getByLabel("Upload the file").setInputFiles({ name: "a.png", mimeType: "image/png", buffer: PIXEL });
    await expect(dialog).toContainText("To approve");
    await dialog.getByRole("button", { name: "Approve" }).click();
    await expect(dialog).toContainText("Tick this once you have checked it.");
    await dialog.getByRole("checkbox").check();
    await expectNoAxeViolations(page);
    await page.screenshot({ path: `${shots}/review.png` });
    await dialog.getByRole("button", { name: "Approve" }).click();
    await expect(dialog.getByRole("heading", { name: "Mark as posted" })).toBeVisible();

    await dialog.getByRole("button", { name: "Record permission" }).click();
    await dialog.getByLabel("The creator allows").selectOption({ label: "Paid ads, posts and site" });
    await dialog.getByLabel("First day").fill("2026-12-01");
    await dialog.getByLabel("Last day").fill("2099-12-31");
    await dialog.getByRole("button", { name: "Save rights" }).click();
    await expect(dialog).toContainText("Say where the permission is written");
    await dialog.getByLabel("Where it is written").fill("Contract, clause 4");
    await dialog.getByRole("button", { name: "Save rights" }).click();
    await expect(dialog).toContainText("Ads until 31 Dec 2099");
    await dialog.getByLabel("Link to the post").fill("https://social.example/reel");
    await dialog.getByRole("button", { name: "Mark as posted" }).click();
    await expect(dialog.getByRole("link", { name: "Open the link" })).toBeVisible();

    await expect(dialog).toContainText("There is no open ad draft for this client.");
    await withSql(
      (sql) => sql`
        insert into core.ad_drafts (client_id, brief, campaign_ref, ad_set_ref, placement, created_by)
        select ${id}, '{"text":"Monsoon ads","product_id":null}'::jsonb, 'meta:1', 'meta:2', 'automatic', id
        from core.users where role = 'admin' limit 1`,
    );
    await page.reload();
    await page.getByRole("button", { name: "Reel from Asha P" }).click();
    await dialog.getByRole("button", { name: "Add to ad draft" }).click();
    await expect(dialog).toContainText("Choose an ad draft.");
    await dialog.getByLabel("Ad draft").selectOption({ label: "Monsoon ads" });
    await settled(page);
    await expectNoAxeViolations(page);
    await page.screenshot({ path: `${shots}/use-in-ad.png` });
    await dialog.getByRole("button", { name: "Add to ad draft" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Monsoon ads" })).toBeVisible();
    const visuals = page.getByRole("region", { name: "Visuals" });
    await expect(visuals).toContainText("From Asha P. Ads until 31 Dec 2099");
    await expect(visuals.getByRole("img").first()).toHaveJSProperty("naturalWidth", 1);
    await expectNoAxeViolations(page);
    await page.screenshot({ path: `${shots}/ad-draft.png`, fullPage: true });
  } finally {
    const archived = await page.request.patch(`/api/admin/clients/${id}`, { data: { active: false } });
    expect(archived.ok()).toBe(true);
  }
});

test("a marketer cannot open a creator's contact details", async ({ page }) => {
  const email = `e2e-marketer-${Date.now().toString(36)}@example.com`;
  const rows = await withSql(async (sql) => {
    await sql`insert into core.users (email, name, role) values (${email}, 'E2E Marketer', 'marketer')`;
    return sql<{ id: string }[]>`select id::text from core.creators where client_id = ${DEMO} limit 1`;
  });
  try {
    await page.goto("/");
    await page.getByRole("button", { name: new RegExp(email) }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Home" })).toBeVisible();
    const refused = await page.request.post(`/api/c/${DEMO}/creators/${rows[0]?.id ?? ""}/contact`, {
      data: { kind: "reveal" },
    });
    expect(refused.status()).toBe(403);
  } finally {
    await withSql((sql) => sql`delete from core.users where email = ${email}`);
  }
});

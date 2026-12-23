import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import postgres from "postgres";

const shots = "test-results/screens/M3";
const demo = "demo_home_textiles";
const REVENUE_TRUTH = "revenue_truth:budget_shift:meta:120000001001>google:5000001001";
const BRIEF = "paid_vs_ai_answers:content_brief:blankets";
const PRICE = "feed_audit:fix_price:8000000106";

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

function tableRows(page: Page, name: string) {
  return page.getByRole("region", { name }).locator("tbody").getByRole("row");
}

async function demoActionId(fingerprint: string): Promise<string> {
  const sql = postgres(process.env["DATABASE_URL"] ?? "", { max: 1, onnotice: () => undefined });
  try {
    const rows = await sql<{ id: string }[]>`
      select id from core.actions where client_id = ${demo} and fingerprint = ${fingerprint}`;
    return rows[0]?.id ?? "";
  } finally {
    await sql.end({ timeout: 5 });
  }
}

async function copyDemoActions(clientId: string): Promise<Record<string, string>> {
  const sql = postgres(process.env["DATABASE_URL"] ?? "", { max: 1, onnotice: () => undefined });
  try {
    const copies = [
      { fingerprint: REVENUE_TRUTH, status: "to_review", tag: "approve" },
      { fingerprint: REVENUE_TRUTH, status: "to_review", tag: "edit" },
      { fingerprint: PRICE, status: "to_review", tag: "decline" },
      { fingerprint: BRIEF, status: "executing", tag: "done" },
    ];
    const ids: Record<string, string> = {};
    for (const copy of copies) {
      const rows = await sql<{ id: string }[]>`
        insert into core.actions (client_id, check_key, title, priority, est_impact_paise_month, impact_kind,
          confidence, finding, evidence, reasoning, proposal, measurement, fingerprint, status)
        select ${clientId}, check_key, title, priority, est_impact_paise_month, impact_kind, confidence, finding,
          evidence, reasoning, proposal, measurement, fingerprint || ':' || ${copy.tag}, ${copy.status}
        from core.actions where client_id = ${demo} and fingerprint = ${copy.fingerprint}
        returning id`;
      const id = rows[0]?.id ?? "";
      await sql`insert into core.action_events (client_id, action_id, type, actor, payload)
        values (${clientId}, ${id}, 'created', 'system', '{}'::jsonb)`;
      ids[copy.tag] = id;
    }
    return ids;
  } finally {
    await sql.end({ timeout: 5 });
  }
}

test.describe("Actions on the demo client", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("lists the 12 Actions to review with counts, figures and the ranked table", async ({ page }) => {
    await signIn(page);
    await page.goto(`/c/${demo}/actions`);
    await expect(page.getByRole("heading", { level: 1, name: "Actions" })).toBeVisible();
    await expect(page.getByRole("banner").getByText(/Last run .* IST · 12 checks · Sample data/)).toBeVisible();
    await expect(page.getByRole("tab", { name: "To review (12)" })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("banner").getByRole("button", { name: "Run checks now" })).toBeVisible();
    expect(await figures(page)).toEqual([
      "Open Actions12",
      "Estimated impact+₹68,689",
      "Accepted last 30 daysnot measured",
      "Verified gainnot measured",
    ]);
    const rows = tableRows(page, "To review");
    await expect(rows).toHaveCount(12);
    await expect(rows.first()).toContainText(
      /Move ₹15,000 from AC blankets, summer prospecting to Shopping: knitted bed cover sets.*Revenue truth.*High.*\+₹40,650/,
    );
    await expectNoAxeViolations(page);
    await page.screenshot({ path: `${shots}/actions-light.png`, fullPage: true });

    await page.getByRole("tab", { name: /To review/ }).focus();
    await page.keyboard.press("ArrowRight");
    await expect(page.getByRole("tab", { name: /Approved, measuring/ })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("heading", { name: "No Actions in Approved, measuring" })).toBeVisible();
  });

  test("opens a row and returns by its breadcrumb without reloading the document", async ({ page }) => {
    await signIn(page);
    await page.goto(`/c/${demo}/actions`, { waitUntil: "networkidle" });
    const documents: string[] = [];
    page.on("request", (request) => {
      if (request.isNavigationRequest()) documents.push(request.url());
    });
    await tableRows(page, "To review").first().getByRole("link").click();
    await expect(page.getByRole("region", { name: "Decision" })).toBeVisible();
    await page.getByRole("navigation", { name: "Breadcrumb" }).getByRole("link", { name: "Actions" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Actions" })).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/c/${demo}/actions$`));
    expect(documents).toEqual([]);
  });

  test("shows the revenue-truth Action with its evidence, proposed change and decision", async ({ page }) => {
    await signIn(page);
    await page.goto(`/c/${demo}/actions/${await demoActionId(REVENUE_TRUTH)}`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "Move ₹15,000 from AC blankets, summer prospecting to Shopping: knitted bed cover sets",
    );
    await expect(page.getByRole("region", { name: "AI finding" })).toContainText("Revenue truth check");
    await expect(
      page
        .getByRole("region", { name: "Evidence" })
        .getByText(/^Source: /)
        .first(),
    ).toBeVisible();
    const evidenceFrames = page.getByRole("region", { name: /^Evidence: / });
    await expect(evidenceFrames.first()).toBeVisible();
    const hidden: unknown = await evidenceFrames.evaluateAll((frames) =>
      frames.map((frame) => frame.scrollWidth - frame.clientWidth),
    );
    expect(hidden).toEqual([0, 0]);
    const change = page.getByRole("region", { name: "Proposed change" });
    await expect(change).toContainText("₹15,000 a month");
    await expect(change).toContainText("AC blankets, summer prospecting");
    await expect(change).toContainText("+₹40,650 a month");
    await expect(page.getByRole("region", { name: "How we will measure it" })).toContainText(
      "14 days after the change",
    );
    const decision = page.getByRole("region", { name: "Decision" });
    await expect(decision.getByRole("button", { name: "Approve" })).toBeVisible();
    await expect(decision.getByRole("button", { name: "Edit amounts" })).toBeVisible();
    await expect(decision.getByRole("button", { name: "Decline" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Timeline" })).toContainText("Raised by the Revenue truth check");
    await expectNoAxeViolations(page);
    await page.screenshot({ path: `${shots}/action-detail-light.png`, fullPage: true });
  });
});

test.describe("Actions in the dark theme", () => {
  test.use({ colorScheme: "dark", viewport: { width: 1440, height: 900 } });

  test("list and detail pass axe in dark", async ({ page }) => {
    await signIn(page);
    await page.goto(`/c/${demo}/actions`);
    await expect(tableRows(page, "To review")).toHaveCount(12);
    await expectNoAxeViolations(page);
    await page.screenshot({ path: `${shots}/actions-dark.png`, fullPage: true });
    await page.goto(`/c/${demo}/actions/${await demoActionId(REVENUE_TRUTH)}`);
    await expect(page.getByRole("region", { name: "Decision" })).toBeVisible();
    await expectNoAxeViolations(page);
    await page.screenshot({ path: `${shots}/action-detail-dark.png`, fullPage: true });
  });
});

test("approve, edit amounts, decline with a reason and done move each Action and write the timeline", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  const id = `e2e_a${Date.now().toString(36).slice(-6)}`;
  const created = await page.request.post("/api/admin/clients", {
    data: { name: `E2E actions ${id}`, slug: id, timezone: "Asia/Kolkata" },
  });
  expect(created.ok()).toBe(true);
  const ids = await copyDemoActions(id);

  await page.goto(`/c/${id}/actions`);
  await expect(page.getByRole("tab", { name: "To review (3)" })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Approved, measuring (1)" })).toBeVisible();

  await page.goto(`/c/${id}/actions/${ids["approve"]}`);
  const decision = page.getByRole("region", { name: "Decision" });
  await decision.getByLabel("Note for the team (optional)").fill("Keep Meta above ₹20,000");
  await decision.getByRole("button", { name: "Approve" }).click();
  await expect(decision.getByText("Approved", { exact: true })).toBeVisible();
  await expect(decision).toContainText("Approved. Waiting to be applied.");
  const timeline = page.getByRole("region", { name: "Timeline" });
  await expect(timeline).toContainText(/Approved\s*Keep Meta above ₹20,000\s*Demo Admin/);

  await page.goto(`/c/${id}/actions/${ids["edit"]}`);
  await page.getByRole("button", { name: "Edit amounts" }).click();
  const edit = page.getByRole("dialog", { name: "Edit amounts" });
  await edit.getByLabel("Amount to move a month (₹)").fill("10000");
  await edit.getByRole("button", { name: "Approve with these amounts" }).click();
  await expect(edit).toBeHidden();
  await expect(page.getByRole("region", { name: "Timeline" })).toContainText("Monthly amount: ₹15,000 → ₹10,000");
  await expect(page.getByRole("region", { name: "Proposed change" })).toContainText("₹10,000 a month");

  await page.goto(`/c/${id}/actions/${ids["decline"]}`);
  await page.getByRole("button", { name: "Decline" }).click();
  const decline = page.getByRole("dialog", { name: "Decline Action" });
  await decline.getByRole("button", { name: "Decline Action" }).click();
  await expect(decline.getByText("Choose a reason.")).toBeVisible();
  await decline.getByLabel("Other", { exact: true }).check();
  await decline.getByRole("button", { name: "Decline Action" }).click();
  await expect(decline.getByText("Say why, so the check can learn from it.")).toBeVisible();
  await expect(decline.getByLabel("Note (optional unless Other)")).toBeFocused();
  await decline.getByLabel("The numbers look wrong").check();
  await decline.getByRole("button", { name: "Decline Action" }).click();
  await expect(decline).toBeHidden();
  await expect(page.getByRole("region", { name: "Timeline" })).toContainText("Declined: The numbers look wrong");

  await page.goto(`/c/${id}/actions/${ids["done"]}`);
  await page.getByRole("button", { name: "Mark done" }).click();
  await expect(page.getByRole("region", { name: "Decision" })).toContainText("Measuring until");
  await expect(page.getByRole("region", { name: "Timeline" })).toContainText("Marked done");

  await page.goto(`/c/${id}/actions?tab=declined`);
  await expect(page.getByRole("tab", { name: "To review (0)" })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Approved, measuring (3)" })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Declined (1)" })).toHaveAttribute("aria-selected", "true");
  const refused = await page.request.post(`/api/actions/${ids["decline"]}/approve`, { data: {} });
  expect(refused.status()).toBe(409);
  const archived = await page.request.patch(`/api/admin/clients/${id}`, { data: { active: false } });
  expect(archived.ok()).toBe(true);
});

test("a client with no Actions sees one empty state", async ({ page }) => {
  await signIn(page);
  const id = `e2e_n${Date.now().toString(36).slice(-6)}`;
  const created = await page.request.post("/api/admin/clients", {
    data: { name: `E2E none ${id}`, slug: id, timezone: "Asia/Kolkata" },
  });
  expect(created.ok()).toBe(true);
  await page.goto(`/c/${id}/actions`);
  await expect(page.getByRole("heading", { name: "No Actions yet" })).toBeVisible();
  await expect(page.getByRole("tablist")).toHaveCount(0);
  await expectNoAxeViolations(page);
  await page.request.patch(`/api/admin/clients/${id}`, { data: { active: false } });
});

for (const width of [390, 320]) {
  test(`Actions never scroll the window sideways at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await signIn(page);
    for (const path of [`/c/${demo}/actions`, `/c/${demo}/actions/${await demoActionId(REVENUE_TRUTH)}`]) {
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      const overflow = await page.evaluate(
        "document.documentElement.scrollWidth - document.documentElement.clientWidth",
      );
      expect(overflow).toBe(0);
    }
  });
}

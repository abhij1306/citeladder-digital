import { execFileSync } from "node:child_process";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import postgres from "postgres";

const shots = "test-results/screens/M5b";
const demo = "demo_home_textiles";
const skills = `/c/${demo}/skills`;
const WASTE_ACTION = "Add 3 negative keywords to Search: brand and bed covers";
const SKILL_TITLES = [
  "Campaign post-mortem",
  "Channel mix",
  "Client month report",
  "Keyword audit",
  "Landing page check",
  "Product deep dive",
  "Search-term waste",
];

async function signIn(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: /Demo Admin/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Home" })).toBeVisible();
}

async function expectNoAxeViolations(page: Page) {
  await page.evaluate(
    "Promise.all(document.getAnimations().filter((animation) => animation instanceof CSSTransition).map((animation) => animation.finished.catch(() => undefined)))",
  );
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations.map((violation) => `${violation.id}: ${violation.help}`)).toEqual([]);
}

async function withSql<T>(work: (sql: postgres.Sql) => Promise<T>): Promise<T> {
  const sql = postgres(process.env["DATABASE_URL"] ?? "", { max: 1, onnotice: () => undefined });
  try {
    return await work(sql);
  } finally {
    await sql.end({ timeout: 5 });
  }
}

function resetDemoSkills() {
  return withSql(async (sql) => {
    await sql`delete from core.action_events where client_id = ${demo} and action_id in
      (select id from core.actions where client_id = ${demo} and skill_run_id is not null)`;
    await sql`delete from core.actions where client_id = ${demo} and skill_run_id is not null`;
    await sql`update core.skill_runs set status = 'failed', finished_at = now(), error = 'closed by the e2e reset'
      where client_id = ${demo} and status in ('queued', 'running')`;
    await sql`update core.clients set skill_daily_cap_paise = 150000 where id = ${demo}`;
  });
}

function runQueuedSkill(runId: string) {
  execFileSync(
    "pnpm",
    [
      "--filter",
      "@citeladder/worker",
      "exec",
      "node",
      "--env-file-if-exists=../../.env",
      "src/bin/seed-demo.ts",
      "--skill-run",
      runId,
    ],
    { stdio: "ignore", timeout: 120_000 },
  );
}

test.describe.configure({ mode: "serial" });

test.beforeAll(resetDemoSkills);
test.afterAll(resetDemoSkills);

test.describe("skills on the demo client", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("runs Keyword audit: the report shows the wasted terms and its Action waits in To review", async ({ page }) => {
    await signIn(page);
    await page.getByRole("link", { name: "Skills" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Skills" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Skills" })).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("banner").getByText(/Spent today ₹[\d,]+ of the ₹1,500 daily cap/)).toBeVisible();
    for (const title of SKILL_TITLES) {
      await expect(page.getByRole("region", { name: title, exact: true })).toBeVisible();
    }
    await expect(page.getByRole("region", { name: "Run history", exact: true })).toBeVisible();
    await expectNoAxeViolations(page);
    await page.screenshot({ path: `${shots}/skills-light.png`, fullPage: true });

    await page.getByRole("button", { name: "Run Keyword audit" }).click();
    const dialog = page.getByRole("dialog", { name: "Run Keyword audit" });
    await expect(dialog.getByLabel("Period (days)")).toHaveValue("30");
    await dialog.getByLabel("Period (days)").fill("0");
    await dialog.getByRole("button", { name: "Run skill" }).click();
    await expect(dialog.getByText("Enter a whole number of days from 1 to 400.")).toBeVisible();
    await expect(dialog.getByLabel("Period (days)")).toBeFocused();
    await dialog.getByLabel("Period (days)").fill("30");
    await expectNoAxeViolations(page);
    await dialog.getByRole("button", { name: "Run skill" }).click();

    await expect(page).toHaveURL(/\/skills\/runs\/[0-9a-f-]{36}$/);
    const runId = page.url().split("/").at(-1) ?? "";
    await expect(page.getByRole("heading", { level: 1, name: "Keyword audit" })).toBeVisible();
    await expect(page.getByRole("status").filter({ hasText: /Queued|Running/ })).toBeVisible();
    runQueuedSkill(runId);

    const summary = page.getByRole("complementary", { name: "AI summary" });
    await expect(summary).toContainText("Search: brand and bed covers returned 0.00×", { timeout: 15_000 });
    const findings = page.getByRole("region", { name: "Findings table" });
    await expect(findings.getByRole("row").filter({ hasText: "3 search terms with no conversions" })).toContainText(
      "king size bed cover set spent ₹365.73, knitted bed cover ₹352.70 and bed cover set online ₹331.16",
    );
    await expect(findings.getByRole("row")).toHaveCount(4);
    await expect(page.getByRole("region", { name: "Evidence", exact: true })).toContainText("Google Ads MCP");
    const raised = page.getByRole("region", { name: "Actions raised", exact: true });
    await expect(raised.getByRole("link", { name: WASTE_ACTION })).toBeVisible();
    await expect(raised).toContainText("To review");
    await expect(page.getByText("Done", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Export" })).toBeVisible();
    await expectNoAxeViolations(page);
    await page.screenshot({ path: `${shots}/skill-report-light.png`, fullPage: true });

    const markdown = await page.request.get(`/api/skill-runs/${runId}/markdown`);
    expect(markdown.headers()["content-type"]).toContain("text/markdown");
    expect(await markdown.text()).toContain("| 3 search terms with no conversions |");

    await page.emulateMedia({ colorScheme: "dark" });
    await page.reload();
    await expect(summary).toBeVisible();
    await expectNoAxeViolations(page);
    await page.screenshot({ path: `${shots}/skill-report-dark.png`, fullPage: true });
    await page.emulateMedia({ colorScheme: "light" });

    await page.goto(`/c/${demo}/actions`);
    const row = page.getByRole("row").filter({ hasText: WASTE_ACTION });
    await expect(row).toContainText("Keyword audit skill");
    await row.getByRole("link", { name: WASTE_ACTION }).click();
    await expect(page.getByText(/^Keyword audit skill · /)).toBeVisible();
    await expect(page.getByText("Raised by the Keyword audit skill")).toBeVisible();

    await page.goto(skills);
    const history = page.getByRole("region", { name: "Run history table" });
    await expect(history.getByRole("row").filter({ hasText: "Keyword audit" }).first()).toContainText(
      /Google Ads account: Connected account · Period \(days\): 30 days\s*Demo Admin.*Done/,
    );
  });

  test("the daily cap disables Run and says why", async ({ page }) => {
    await withSql((sql) => sql`update core.clients set skill_daily_cap_paise = 0 where id = ${demo}`);
    try {
      await signIn(page);
      await page.goto(skills);
      const note = page.getByRole("note", { name: "Daily skill cap" });
      await expect(note).toContainText("which has reached the daily cap of ₹0. Skills can run again tomorrow.");
      const run = page.getByRole("button", { name: "Run Keyword audit" });
      await expect(run).toBeDisabled();
      await expect(run).toHaveAccessibleDescription(/reached the daily cap of ₹0/);
      await expectNoAxeViolations(page);
      await page.emulateMedia({ colorScheme: "dark" });
      await page.evaluate(
        "Promise.all(document.getAnimations().filter((item) => item instanceof CSSTransition).map((item) => item.finished))",
      );
      await expectNoAxeViolations(page);
      await page.screenshot({ path: `${shots}/skills-dark-capped.png`, fullPage: true });
    } finally {
      await withSql((sql) => sql`update core.clients set skill_daily_cap_paise = 150000 where id = ${demo}`);
    }
  });

  test("a failed run says what failed and offers Retry", async ({ page }) => {
    const runId = await withSql(async (sql) => {
      const rows = await sql<{ id: string }[]>`
        insert into core.skill_runs (client_id, skill_key, inputs, started_by, status, started_at, finished_at, error)
        select ${demo}, 'client_month_report', '{"month": "2026-11"}'::jsonb, id, 'failed', now() - interval '2 minutes',
          now(), 'the job queue did not confirm the run'
        from core.users order by created_at limit 1
        returning id`;
      return rows[0]?.id ?? "";
    });
    await signIn(page);
    await page.goto(`${skills}/runs/${runId}`);
    await expect(page.getByRole("heading", { level: 1, name: "Client month report" })).toBeVisible();
    await expect(
      page.getByRole("alert").filter({ hasText: "The run failed: the job queue did not confirm the run." }),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Retry" })).toBeVisible();
    await expect(page.getByText("Month: Nov 2026")).toBeVisible();
    await expectNoAxeViolations(page);
  });
});

test("the Skills screen never scrolls the window sideways at 390 px", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  await page.goto(skills);
  await expect(page.getByRole("heading", { level: 1, name: "Skills" })).toBeVisible();
  const overflow = await page.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth");
  expect(overflow).toBe(0);
  await page.goto(`/c/${demo}/products`);
  await expect(page.getByRole("link", { name: "Run a skill" })).toHaveAttribute("href", skills);
});

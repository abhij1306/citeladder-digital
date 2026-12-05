import { expect, test, type Page } from "@playwright/test";
import { checkScreen, DEMO, SHOT_THEMES, SHOT_WIDTHS, signIn, withSql, type Screen } from "./final-screens.ts";

const BRIEF = "Cotton AC blankets that stay cool on summer nights.";

async function newDraft(page: Page): Promise<string> {
  const created = await page.request.post(`/api/c/${DEMO}/ad-drafts`, {
    data: {
      brief: BRIEF,
      product_id: null,
      campaign_ref: "meta:120000001001",
      ad_set_id: "120000002001",
      placement: "automatic",
      brief_action_id: null,
    },
  });
  expect(created.status()).toBe(201);
  const body: unknown = await created.json();
  const id = typeof body === "object" && body !== null && "id" in body ? String(body.id) : "";
  expect(id).not.toBe("");
  return id;
}

function dropDraft(id: string) {
  return withSql(async (sql) => {
    await sql`delete from core.ad_draft_items where client_id = ${DEMO} and draft_id = ${id}`;
    await sql`delete from core.ad_drafts where client_id = ${DEMO} and id = ${id}`;
  });
}

async function skillReport(): Promise<Screen> {
  const runs = await withSql(
    (sql) => sql<{ id: string; title: string }[]>`
      select r.id, s.title from core.skill_runs r join core.skills s using (skill_key)
      where r.client_id = ${DEMO} and r.status = 'ok' order by r.finished_at desc limit 1`,
  );
  const run = runs[0];
  if (run === undefined) throw new Error("the skill report comes from the demo-writers project: run it first");
  return { name: "skill-report", path: `/c/${DEMO}/skills/runs/${run.id}`, title: run.title };
}

for (const theme of SHOT_THEMES) {
  for (const size of SHOT_WIDTHS) {
    test.describe(`final reports, ${theme}, ${size.label}`, () => {
      test.use({ colorScheme: theme, viewport: { width: size.width, height: size.height } });

      test("the skill report and an ad draft render with no axe violations", async ({ page }) => {
        await signIn(page);
        const report = await skillReport();
        await test.step(report.name, () => checkScreen(page, { screen: report, theme, ...size }));
        const draft = await newDraft(page);
        try {
          const screen = { name: "ad-draft", path: `/c/${DEMO}/creatives/drafts/${draft}`, title: BRIEF };
          await test.step(screen.name, () => checkScreen(page, { screen, theme, ...size }));
        } finally {
          await dropDraft(draft);
        }
      });
    });
  }
}

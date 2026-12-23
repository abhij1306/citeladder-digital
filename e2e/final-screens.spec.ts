import { expect, test } from "@playwright/test";
import { checkScreen, DEMO, SHOT_THEMES, SHOT_WIDTHS, signIn, withSql, type Screen } from "./final-screens.ts";

const REVENUE_TRUTH = "revenue_truth:budget_shift:meta:120000001001>google:5000001001";
const FLOW = encodeURIComponent("abandoned_checkout:checkout_no_order_7d");

const SCREENS: readonly Screen[] = [
  { name: "home", path: `/c/${DEMO}`, title: "Home" },
  { name: "actions", path: `/c/${DEMO}/actions`, title: "Actions" },
  { name: "alerts", path: `/c/${DEMO}/alerts`, title: "Alerts" },
  { name: "goals", path: `/c/${DEMO}/goals`, title: "Goals and plan" },
  { name: "reports", path: `/c/${DEMO}/reports`, title: "Reports" },
  { name: "revenue", path: `/c/${DEMO}/revenue`, title: "Revenue truth" },
  { name: "products", path: `/c/${DEMO}/products`, title: "Products" },
  { name: "creatives", path: `/c/${DEMO}/creatives`, title: "Creatives" },
  { name: "skills", path: `/c/${DEMO}/skills`, title: "Skills" },
  { name: "competitor-ads", path: `/c/${DEMO}/competitor-ads`, title: "Competitor ads" },
  { name: "campaigns", path: `/c/${DEMO}/campaigns`, title: "Campaigns" },
  { name: "flows", path: `/c/${DEMO}/flows`, title: "Flows" },
  { name: "flow", path: `/c/${DEMO}/flows/${FLOW}`, title: "Abandoned checkout" },
  { name: "contacts", path: `/c/${DEMO}/contacts`, title: "Contacts and segments" },
  { name: "conversion", path: `/c/${DEMO}/conversion?period=2026-11`, title: "Landing pages" },
  { name: "creators", path: `/c/${DEMO}/creators`, title: "Creators" },
  { name: "settings", path: `/c/${DEMO}/settings`, title: "Connections and agents" },
  { name: "clients", path: "/clients", title: "All clients" },
  { name: "admin", path: "/admin", title: "Admin" },
];

async function actionDetail(): Promise<Screen> {
  const rows = await withSql(
    (sql) => sql<{ id: string; title: string }[]>`
      select id, title from core.actions where client_id = ${DEMO} and fingerprint = ${REVENUE_TRUTH}`,
  );
  const row = rows[0];
  if (row === undefined) throw new Error("the demo revenue-truth Action is missing: run pnpm db:seed");
  return { name: "action-detail", path: `/c/${DEMO}/actions/${row.id}`, title: row.title };
}

async function creatorCampaign(): Promise<Screen> {
  const rows = await withSql(
    (sql) => sql<{ id: string }[]>`
      select id::text from core.creator_campaigns where client_id = ${DEMO} and name = 'Festive bedroom makeover'`,
  );
  const row = rows[0];
  if (row === undefined) throw new Error("the demo creator campaign is missing: run pnpm db:seed");
  return { name: "creator-campaign", path: `/c/${DEMO}/creators/${row.id}`, title: "Festive bedroom makeover" };
}

test.describe("tables wider than their card", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("fade the edge they can still scroll toward", async ({ page }) => {
    await signIn(page);
    const frame = `document.querySelector('[role="region"][aria-label="Channel figures"]')`;
    await expect(page.getByRole("region", { name: "Channel figures" })).toBeVisible();
    const fades = () =>
      page.evaluate(
        `(() => { const style = getComputedStyle(${frame}); return [style.getPropertyValue("--edge-fade-start"), style.getPropertyValue("--edge-fade-end")]; })()`,
      );
    await expect.poll(fades).toEqual(["0px", "32px"]);
    await page.evaluate(`${frame}.scrollTo({ left: ${frame}.scrollWidth })`);
    await expect.poll(fades).toEqual(["32px", "0px"]);
  });
});

test.describe.configure({ mode: "parallel" });

for (const theme of SHOT_THEMES) {
  for (const size of SHOT_WIDTHS) {
    test.describe(`final screens, ${theme}, ${size.label}`, () => {
      test.use({ colorScheme: theme, viewport: { width: size.width, height: size.height } });

      test("every screen renders with no axe violations and no sideways scroll", async ({ page }) => {
        test.setTimeout(180_000);
        await signIn(page);
        for (const screen of [...SCREENS, await actionDetail(), await creatorCampaign()]) {
          await test.step(screen.name, () => checkScreen(page, { screen, theme, ...size }));
        }
      });
    });
  }
}

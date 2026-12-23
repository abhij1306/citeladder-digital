import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import postgres from "postgres";

const shots = "test-results/screens/M5b";
const demo = "demo_home_textiles";
const screen = `/c/${demo}/competitor-ads`;

async function signIn(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: /Demo Admin/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Home" })).toBeVisible();
}

async function expectNoAxeViolations(page: Page) {
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations.map((violation) => `${violation.id}: ${violation.help}`)).toEqual([]);
}

async function withDatabase<T>(work: (sql: postgres.Sql) => Promise<T>): Promise<T> {
  const sql = postgres(process.env["DATABASE_URL"] ?? "", { max: 1, onnotice: () => undefined });
  try {
    return await work(sql);
  } finally {
    await sql.end({ timeout: 5 });
  }
}

function brief(page: Page) {
  return page.getByRole("region", { name: "This week's brief" });
}

function ads(page: Page) {
  return page.getByRole("list", { name: "Ads" }).getByRole("listitem");
}

test.describe.configure({ mode: "serial" });

test.describe("Competitor ads on the demo client", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("shows the weekly brief, the ad grid and the re-check count", async ({ page }) => {
    await signIn(page);
    await page.getByRole("link", { name: "Competitor ads" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Competitor ads" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Competitor ads" })).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("banner")).toContainText("40 ads from 4 competitors · Sample data");
    await expect(brief(page)).toContainText("24–30 Nov 2026");
    await expect(brief(page)).toContainText(/Long runners\s*8/);
    await expect(brief(page)).toContainText("Social proof: Cosy Weave, Little Nest Store, Rival Linen Co");
    await expect(brief(page)).toContainText("Cosy Weave: Festival and Gifting, Free Christmas gift tag");
    await expect(brief(page)).toContainText("Rival Linen Co: Flat 30% off quilts, 5 variants");
    await expect(ads(page)).toHaveCount(40);
    await expect(page.getByRole("button", { name: "Re-check due (2)" })).toBeVisible();
    await expectNoAxeViolations(page);
    await page.screenshot({ path: `${shots}/competitor-ads-light.png`, fullPage: true });

    await page.getByRole("button", { name: "Competitor", exact: true }).click();
    await page.getByRole("menuitemradio", { name: "Cosy Weave" }).click();
    await expect(page.getByRole("button", { name: "Competitor: Cosy Weave" })).toBeVisible();
    await expect(ads(page)).toHaveCount(10);
    await page.getByRole("button", { name: "Angle", exact: true }).click();
    await page.getByRole("menuitemradio", { name: "Festival" }).click();
    await expect(ads(page)).toHaveCount(1);
  });

  test("re-checks a due ad from its drawer", async ({ page }) => {
    const before = await withDatabase(
      (sql) => sql<{ id: string; status: string; last_seen_active: string }[]>`
        select id::text, status, last_seen_active::text from core.competitor_ads
        where client_id = ${demo} and copy_text like 'Free shipping on every towel set%'`,
    );
    const ad = before[0];
    if (ad === undefined) throw new Error("demo towel ad is not seeded");
    const started = new Date();
    try {
      await signIn(page);
      await page.goto(screen);
      await page.getByRole("button", { name: "Re-check due (2)" }).click();
      await expect(ads(page)).toHaveCount(2);
      await ads(page).filter({ hasText: "Rival Linen Co" }).getByRole("button").click();
      const drawer = page.getByRole("dialog", { name: "Rival Linen Co" });
      await expect(drawer).toContainText("Free shipping on every towel set this month.");
      await expect(drawer).toContainText(/Days running\s*2 days/);
      await drawer.evaluate("(element) => Promise.all(element.getAnimations().map((animation) => animation.finished))");
      await expectNoAxeViolations(page);
      await page.screenshot({ path: `${shots}/competitor-ads-drawer-light.png` });
      await drawer.getByRole("button", { name: "Stopped" }).click();
      await expect(drawer.getByRole("status")).toHaveText("Checked today: stopped.");
      await expect(drawer).toContainText(/Check history.*Stopped/s);
      await page.keyboard.press("Escape");
      await expect(drawer).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Re-check due (1)" })).toBeVisible();
    } finally {
      await withDatabase(async (sql) => {
        await sql`delete from core.competitor_ad_checks where competitor_ad_id = ${ad.id}::uuid and source = 'manual' and checked_by <> 'system' and checked_at >= ${started}`;
        await sql`update core.competitor_ads set status = ${ad.status}, last_seen_active = ${ad.last_seen_active}::date where id = ${ad.id}::uuid`;
      });
    }
  });

  test("adds an ad with its asset and checks the form in the app", async ({ page }) => {
    const adUrl = `https://www.facebook.com/ads/library/?id=e2e${Date.now().toString(36)}`;
    try {
      await signIn(page);
      await page.goto(screen);
      await page.getByRole("button", { name: "Add ad" }).click();
      const dialog = page.getByRole("dialog", { name: "Add a competitor ad" });
      await dialog.getByRole("button", { name: "Add ad" }).click();
      await expect(dialog.getByLabel("Competitor")).toBeFocused();
      await expect(dialog.getByLabel("Competitor")).toHaveAttribute("aria-invalid", "true");
      await expect(dialog).toContainText("Choose a competitor.");
      await dialog.getByLabel("Competitor").selectOption({ label: "Softloom Home" });
      await dialog.getByLabel("Ad Library or ad link").fill(adUrl);
      await dialog.getByLabel("Platform").selectOption({ label: "Instagram" });
      await dialog.getByLabel("Format").selectOption({ label: "Image" });
      await dialog.getByLabel("Start date").fill("2026-11-25");
      await dialog.getByLabel("Copy text").fill("Linen bedsheets rated 4.7 by verified buyers, now 15% off.");
      await dialog.getByLabel("Image, video or screenshot").setInputFiles({
        name: "ad.png",
        mimeType: "image/png",
        buffer: Buffer.from(
          "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
          "base64",
        ),
      });
      await expectNoAxeViolations(page);
      await dialog.getByRole("button", { name: "Add ad" }).click();
      await expect(dialog.getByRole("status")).toContainText("Ad added.");
      await dialog.getByRole("button", { name: "Done" }).click();
      await expect(page.getByRole("banner")).toContainText("41 ads from 4 competitors");
      const saved = await withDatabase(
        (sql) => sql<{ id: string }[]>`select id::text from core.competitor_ads where external_ref = ${adUrl}`,
      );
      const added = ads(page).filter({ has: page.locator(`img[src*="${saved[0]?.id ?? "missing"}"]`) });
      await expect(added).toHaveCount(1);
      await expect(added).toContainText("Softloom Home");
      await added.scrollIntoViewIfNeeded();
      await expect(added.getByRole("img")).toHaveJSProperty("complete", true);
    } finally {
      await withDatabase(async (sql) => {
        await sql`delete from core.competitor_ad_checks where competitor_ad_id in (select id from core.competitor_ads where external_ref = ${adUrl})`;
        await sql`delete from core.competitor_ads where external_ref = ${adUrl}`;
      });
    }
  });
});

test.describe("Competitor ads in the dark theme", () => {
  test.use({ colorScheme: "dark", viewport: { width: 1440, height: 900 } });

  test("renders with no axe violations", async ({ page }) => {
    await signIn(page);
    await page.goto(screen);
    await expect(ads(page)).toHaveCount(40);
    await expectNoAxeViolations(page);
    await page.screenshot({ path: `${shots}/competitor-ads-dark.png`, fullPage: true });
  });
});

test("a new client adds its first competitor, opens its live ads and can then add ads", async ({ page }) => {
  await signIn(page);
  const id = `e2e_c${Date.now().toString(36).slice(-6)}`;
  const created = await page.request.post("/api/admin/clients", {
    data: { name: `E2E competitors ${id}`, slug: id, timezone: "Asia/Kolkata" },
  });
  expect(created.ok()).toBe(true);
  try {
    await page.goto(`/c/${id}/competitor-ads`);
    await expect(page.getByRole("heading", { name: "No competitors yet" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Add ad" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Re-check due/ })).toHaveCount(0);
    await expectNoAxeViolations(page);

    await page.getByRole("button", { name: "Add competitor" }).click();
    const form = page.getByRole("dialog", { name: "Add a competitor" });
    await form.getByLabel("Ad Library page link or page ID").fill("https://www.facebook.com/rivallinen");
    await form.getByRole("button", { name: "Save competitor" }).click();
    await expect(form.getByLabel("Brand name")).toBeFocused();
    await expect(form).toContainText("Enter the brand name");
    await expect(form).toContainText("Paste an Ad Library link that contains view_all_page_id");
    await expectNoAxeViolations(page);
    await page.screenshot({ path: `${shots}/competitor-form-light.png` });

    await form.getByLabel("Brand name").fill("Rival Linen Co");
    await form
      .getByLabel("Ad Library page link or page ID")
      .fill("https://www.facebook.com/ads/library/?country=IN&view_all_page_id=300000000001");
    await form.getByLabel("Website").fill("www.rivallinen.example/shop");
    await form.getByRole("button", { name: "Save competitor" }).click();
    const list = page.getByRole("dialog", { name: "Competitors" });
    await expect(list.getByRole("status")).toHaveText("Rival Linen Co is saved.");
    await expect(list.getByRole("link", { name: "Meta ads for Rival Linen Co" })).toHaveAttribute(
      "href",
      /view_all_page_id=300000000001/,
    );
    await expect(list.getByRole("link", { name: "Google ads for Rival Linen Co" })).toHaveAttribute(
      "href",
      /domain=rivallinen\.example/,
    );
    await expectNoAxeViolations(page);
    await page.screenshot({ path: `${shots}/competitor-list-light.png` });

    await list.getByRole("button", { name: "Add competitor" }).click();
    await form.getByLabel("Brand name").fill("Rival Linen Co");
    await form.getByRole("button", { name: "Save competitor" }).click();
    await expect(form).toContainText("already has a competitor with this name");
    await form.getByRole("button", { name: "Back" }).click();
    await list.getByRole("button", { name: "Edit Rival Linen Co" }).click();
    const edit = page.getByRole("dialog", { name: "Edit Rival Linen Co" });
    await expect(edit.getByLabel("Ad Library page link or page ID")).toHaveValue("300000000001");
    await edit.getByLabel("Brand name").fill("Rival Linen");
    await edit.getByRole("button", { name: "Save competitor" }).click();
    await expect(list.getByRole("status")).toHaveText("Rival Linen is saved.");
    await list.getByRole("button", { name: "Done" }).click();
    await expect(page.getByRole("heading", { name: "No competitor ads yet" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Add ad" })).toBeVisible();
  } finally {
    const archived = await page.request.patch(`/api/admin/clients/${id}`, { data: { active: false } });
    expect(archived.ok()).toBe(true);
  }
});

for (const width of [390, 320]) {
  test(`Competitor ads never scrolls the window sideways at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await signIn(page);
    await page.goto(screen);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    const overflow = await page.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth");
    expect(overflow).toBe(0);
  });
}

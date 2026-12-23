import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const shots = "test-results/screens/M3";
const demo = "demo_home_textiles";
const products = `/c/${demo}/products?period=2026-11`;
const creatives = `/c/${demo}/creatives`;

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

function productRow(page: Page, name: string) {
  return page.getByRole("region", { name: "Products by margin after ads" }).getByRole("row").filter({ hasText: name });
}

function card(page: Page, name: string) {
  return page.getByRole("region", { name, exact: true });
}

test.describe.configure({ mode: "serial" });

test.describe("Products and Creatives on the demo client", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("Products shows November margin after ads with what the AI says per product", async ({ page }) => {
    await signIn(page);
    await page.goto(products);
    await expect(page.getByRole("link", { name: "Products" })).toHaveAttribute("aria-current", "page");
    await expect(
      page
        .getByRole("banner")
        .getByText(/^1–30 Nov 2026 · margin from Shopify cost price( and the cost sheet)? · Sample data$/),
    ).toBeVisible();
    const summary = page.getByRole("complementary", { name: "AI summary" });
    await expect(summary).toContainText("Profit by product check");
    expect(await figures(page)).toEqual([
      "Margin after ads₹2.3L",
      "Loss-making after ads2",
      "Low stock with ads on1",
      "Price mismatchesnot measured",
    ]);
    await expect(productRow(page, "Zig Zag Wreath Green").getByRole("cell")).toHaveText([
      "Zig Zag Wreath Green knitted king bed cover set (6 pcs)",
      "₹12,999",
      "22",
      "₹1.67L",
      "₹16,806",
      "₹58,000",
      "42",
      "4%",
      "No Action",
    ]);
    await expect(productRow(page, "Pathway Monument Grey")).toContainText("−₹4,000");
    const zola = productRow(page, "ZOLA Natural Melange");
    await expect(zola).toContainText(/−₹6,200\s*3\s*18%/);
    await expect(zola.getByRole("link", { name: "AI says: Pause ads" })).toHaveAttribute(
      "href",
      new RegExp(`/c/${demo}/actions/[0-9a-f-]{36}$`),
    );
    await expect(productRow(page, "Cecilia Ivory").getByRole("link", { name: "AI says: Reprice" })).toBeVisible();
    await expectNoAxeViolations(page);
    await page.screenshot({ path: `${shots}/products-light.png`, fullPage: true });
  });

  test("the cost sheet upload names bad rows and saves nothing until they are fixed", async ({ page }) => {
    await signIn(page);
    await page.goto(products);
    await page.getByRole("button", { name: "Upload cost sheet" }).click();
    const dialog = page.getByRole("dialog", { name: "Upload cost sheet" });
    const template = await page.request.get(`/api/c/${demo}/costs`);
    expect(template.headers()["content-type"]).toContain("text/csv");
    const sheet = await template.text();
    expect(sheet.split("\r\n")[0]).toBe("product_id,title,cost_inr");
    await dialog.getByRole("button", { name: "Upload" }).click();
    await expect(dialog.getByText("Choose a CSV file.")).toBeVisible();
    await dialog.getByLabel("Cost sheet").setInputFiles({
      name: "costs.csv",
      mimeType: "text/csv",
      buffer: Buffer.from("product_id,cost_inr\n8000000109,abc\nnot_a_product,10\n"),
    });
    await dialog.getByRole("button", { name: "Upload" }).click();
    await expect(dialog.getByText("Nothing was saved.", { exact: false })).toBeVisible();
    await expect(dialog.getByRole("listitem")).toHaveText([
      'Row 2: cost_inr "abc" is not a rupee amount, such as 1499 or 1499.50.',
    ]);
    await expect(dialog.getByLabel("Cost sheet")).toHaveAttribute("aria-invalid", "true");
    await expectNoAxeViolations(page);
    await page.screenshot({ path: `${shots}/products-upload-light.png` });
    await dialog.getByLabel("Cost sheet").setInputFiles({
      name: "costs.csv",
      mimeType: "text/csv",
      buffer: Buffer.from("product_id,cost_inr\nnot_a_product,10\n"),
    });
    await dialog.getByRole("button", { name: "Upload" }).click();
    await expect(dialog.getByRole("listitem")).toHaveText([
      "Row 2: product not_a_product is not in this client's catalog.",
    ]);
    await dialog
      .getByLabel("Cost sheet")
      .setInputFiles({ name: "costs.csv", mimeType: "text/csv", buffer: Buffer.from(sheet) });
    await dialog.getByRole("button", { name: "Upload" }).click();
    await expect(dialog.getByRole("status")).toHaveText(
      "Saved 9 product costs. Margin after ads uses them from now on.",
    );
    await dialog.getByRole("button", { name: "Done" }).click();
    await expect(dialog).toBeHidden();
    await expect(
      page.getByRole("banner").getByText("margin from Shopify cost price and the cost sheet", { exact: false }),
    ).toBeVisible();
    expect(await figures(page)).toContain("Margin after ads₹2.3L");
  });

  test("Creatives shows seven weeks of click rate per creative with fatigue and AI notes", async ({ page }) => {
    await signIn(page);
    await page.goto(creatives);
    await expect(
      page.getByRole("banner").getByText("Last 7 weeks to 30 Nov 2026 · Google, Meta, YouTube · Sample data"),
    ).toBeVisible();
    await expect(page.getByRole("complementary", { name: "AI summary" })).toContainText("Creative fatigue check");
    const reel = card(page, "Gifting reel v2");
    await expect(reel).toContainText("Video · Meta, YouTube");
    await expect(reel).toContainText("Tired");
    await expect(reel).toContainText(/Click rate, first and last week\s*2\.2% → 1\.3%/);
    await expect(reel).toContainText(/Spend, 7 weeks\s*₹/);
    await expect(reel.getByRole("img")).toHaveAttribute("aria-label", /^Click rate by week: 2\.2%, .*, 1\.3%\.$/);
    await expect(reel.getByRole("link", { name: /Retire "Gifting reel v2"/ })).toBeVisible();
    await expect(card(page, "AC blanket, sleep in the cold")).toContainText(/Tiring[\s\S]*1\.9% → 1\.5%/);
    await expect(
      card(page, "AC blanket, sleep in the cold").getByRole("link", { name: /Brief new AC blanket/ }),
    ).toBeVisible();
    const works = page.getByRole("region", { name: "Scores by format, angle and offer" });
    await expect(works.getByRole("row").filter({ hasText: "VideoFormat" })).toContainText("Does better");
    await expect(works.getByRole("row").filter({ hasText: "GiftingAngle" })).toContainText("Too little data");
    await page.getByText("How scores work").click();
    await expect(page.getByText("50 is this client's usual.")).toBeVisible();
    await expect(card(page, "Bed cover flat lay, 6 colours")).toContainText(/Fresh[\s\S]*1\.4% → 1\.7%/);
    await expectNoAxeViolations(page);
    await page.screenshot({ path: `${shots}/creatives-light.png`, fullPage: true });
  });

  test("Draft a creative brief points to the brief already waiting for review", async ({ page }) => {
    await signIn(page);
    await page.goto(creatives);
    await page.getByRole("button", { name: "Draft a creative brief" }).click();
    const dialog = page.getByRole("dialog", { name: "Draft a creative brief" });
    await dialog.getByRole("button", { name: "Draft brief" }).click();
    await expect(dialog.getByRole("status")).toContainText("A creative brief is already waiting for review.");
    await expect(dialog.getByRole("link", { name: "Review the brief" })).toHaveAttribute(
      "href",
      new RegExp(`/c/${demo}/actions/[0-9a-f-]{36}$`),
    );
    await expectNoAxeViolations(page);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    const refused = await page.request.post(`/api/c/${demo}/creatives/brief`, {
      data: { checkKey: "revenue_truth" },
    });
    expect(refused.status()).toBe(400);
  });

  test("the screen APIs return the same numbers", async ({ page }) => {
    await signIn(page);
    const productsBody = await (await page.request.get(`/api/c/${demo}/products?period=2026-11`)).json();
    expect(productsBody).toMatchObject({
      period: { from: "2026-11-01" },
      data: { hasProducts: true, lowStockUnits: 10 },
    });
    expect(productsBody.data.rows).toHaveLength(9);
    const creativesBody = await (await page.request.get(`/api/c/${demo}/creatives`)).json();
    expect(creativesBody).toMatchObject({ data: { hasCreatives: true, windowEnd: "2026-12-01", dropPct: 30 } });
    expect((await page.request.get("/api/c/no_such_client/creatives")).status()).toBe(404);
  });
});

test.describe("Products and Creatives in the dark theme", () => {
  test.use({ colorScheme: "dark", viewport: { width: 1440, height: 900 } });

  test("render with no axe violations", async ({ page }) => {
    await signIn(page);
    await page.goto(products);
    await expect(productRow(page, "ZOLA Natural Melange")).toBeVisible();
    await expectNoAxeViolations(page);
    await page.screenshot({ path: `${shots}/products-dark.png`, fullPage: true });
    await page.goto(creatives);
    await expect(card(page, "Gifting reel v2")).toBeVisible();
    await expectNoAxeViolations(page);
    await page.screenshot({ path: `${shots}/creatives-dark.png`, fullPage: true });
  });
});

test("a client with no data sees one empty state on Products and Creatives", async ({ page }) => {
  await signIn(page);
  const id = `e2e_p${Date.now().toString(36).slice(-6)}`;
  const created = await page.request.post("/api/admin/clients", {
    data: { name: `E2E products ${id}`, slug: id, timezone: "Asia/Kolkata" },
  });
  expect(created.ok()).toBe(true);
  await page.goto(`/c/${id}/products`);
  await expect(page.getByRole("heading", { name: "No products yet" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Upload cost sheet" })).toHaveCount(0);
  await expectNoAxeViolations(page);
  await page.goto(`/c/${id}/creatives`);
  await expect(page.getByRole("heading", { name: "No creatives yet" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Draft a creative brief" })).toHaveCount(0);
  await expectNoAxeViolations(page);
  await page.screenshot({ path: `${shots}/creatives-empty-light.png` });
  const archived = await page.request.patch(`/api/admin/clients/${id}`, { data: { active: false } });
  expect(archived.ok()).toBe(true);
});

for (const width of [390, 320]) {
  test(`Products and Creatives never scroll the window sideways at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await signIn(page);
    for (const path of [products, creatives]) {
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      const overflow = await page.evaluate(
        "document.documentElement.scrollWidth - document.documentElement.clientWidth",
      );
      expect(overflow).toBe(0);
    }
  });
}

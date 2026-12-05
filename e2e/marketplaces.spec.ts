import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { checkScreen, DEMO, SHOT_THEMES, signIn, type Screen } from "./final-screens.ts";

const shots = "test-results/screens/M7";
const period = "period=2026-11";
const marketplaces = `/c/${DEMO}/marketplaces?${period}`;
const upload = `/c/${DEMO}/marketplaces/upload`;
const KELP = "Zig Zag Kelp Brown knitted king bed cover set (6 pcs)";
const MALFORMED = [
  "Date,Item ID,Item Name,City,Quantity Sold,MRP,GMV",
  "2026-10-01,BLINKIT-DHT-00005,Cushion cover set of 5,Bengaluru,three,999.00,2397.00",
  "2026-10-02,BLINKIT-DHT-00007,AC blanket single,Delhi,2,1999.00,abc",
].join("\n");

async function expectNoAxeViolations(page: Page) {
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations.map((violation) => `${violation.id}: ${violation.help}`)).toEqual([]);
}

function figures(page: Page) {
  return page.locator("dl > div").evaluateAll((cards) => cards.map((card) => card.textContent ?? ""));
}

test.describe.configure({ mode: "serial" });

test.describe("Marketplaces on the demo client", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("channel cards and Products by channel show margin per channel and the loss on Amazon", async ({ page }) => {
    await signIn(page);
    await page.goto(marketplaces);
    await expect(page.getByRole("heading", { level: 1, name: "Marketplaces" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Marketplaces" })).toHaveAttribute("aria-current", "page");
    const amazon = page.getByRole("region", { name: "Amazon", exact: true });
    await expect(amazon).toContainText("Full");
    await expect(amazon).toContainText("Sales₹6.7L");
    await expect(amazon).toContainText("Margin after fees and ads₹1.61L");
    await expect(amazon).toContainText("Last data");
    await expect(page.getByRole("region", { name: "Flipkart", exact: true })).toContainText("Stock-outs1");
    await expect(page.getByRole("region", { name: "Blinkit", exact: true })).toContainText("Report upload");

    const products = page.getByRole("region", { name: "Products by channel" });
    const kelp = products.getByRole("row").filter({ hasText: KELP });
    await expect(kelp.filter({ hasText: "Amazon" })).toContainText("−₹5,089");
    await expect(kelp.filter({ hasText: "Amazon" }).getByRole("cell").last()).toHaveClass(/text-negative/);
    await expect(kelp.filter({ hasText: "Shopify" }).getByRole("cell").last()).not.toHaveClass(/text-negative/);

    await page.getByRole("tab", { name: "Ads" }).click();
    await expect(page.getByRole("region", { name: "Marketplace ads" })).toContainText("SP | Zig Zag Kelp Brown");
    await expect(page.getByText("attributed by the marketplace").first()).toBeVisible();
    await page.getByRole("tab", { name: "Listing health" }).click();
    await expect(page.getByRole("region", { name: "Listing health" })).toContainText("off the site price");
    await expectNoAxeViolations(page);
    await page.screenshot({ path: `${shots}/marketplaces.png`, fullPage: true });
  });

  test("Products, Home and Revenue truth filter by channel", async ({ page }) => {
    await signIn(page);
    await page.goto(`/c/${DEMO}/products?${period}`);
    await page.getByRole("button", { name: "Channel" }).click();
    await page.getByRole("menuitem", { name: "Amazon" }).click();
    await expect(page).toHaveURL(/channel=amazon/);
    await expect(page.getByRole("button", { name: "Channel: Amazon" })).toBeVisible();
    const kelp = page.getByRole("region", { name: "Products on Amazon" }).getByRole("row").filter({ hasText: KELP });
    await expect(kelp.getByRole("cell").last()).toHaveClass(/text-negative/);
    expect((await figures(page)).map((figure) => figure.replace(/₹.*|not.*/, ""))).toEqual([
      "Sales",
      "Fees",
      "Ad spend",
      "Margin after fees and ads",
    ]);
    await expectNoAxeViolations(page);

    await page.goto(`/c/${DEMO}?${period}&channel=amazon`);
    await expect(page.getByRole("button", { name: "Channel: Amazon" })).toBeVisible();
    await expect(page.locator("dl > div").first()).toContainText("Sales₹6.7L");

    await page.goto(`/c/${DEMO}/revenue?${period}&channel=amazon`);
    await expect(page.getByRole("banner")).toContainText("ad sales attributed by the marketplace");
    expect(await figures(page)).toEqual(["Sales₹6.7L", "Ad spend₹49K", "Ad sales₹1.36L", "ACoS36%"]);
    await expect(page.getByRole("region", { name: "Amazon ads", exact: true })).toContainText(
      "Attributed by the marketplace",
    );
    await expectNoAxeViolations(page);
    await page.screenshot({ path: `${shots}/revenue-amazon.png`, fullPage: true });
  });

  test("Connections shows each channel's level and last data date", async ({ page }) => {
    await signIn(page);
    await page.goto(`/c/${DEMO}/settings`);
    const channels = page.getByRole("region", { name: "Sales channels" });
    await expect(channels.getByRole("row").filter({ hasText: "Amazon" })).toContainText(/Full.*\d{4}/);
    await expect(channels.getByRole("row").filter({ hasText: "Flipkart" })).toContainText("Partial");
    await expect(channels.getByRole("row").filter({ hasText: "Blinkit" })).toContainText("Report upload");
  });

  test("a malformed report upload is rejected with the reason for each row", async ({ page }) => {
    await signIn(page);
    await page.goto(upload);
    await expect(page.getByRole("heading", { level: 1, name: "Upload report" })).toBeVisible();
    await page.getByLabel("Report", { exact: true }).selectOption("blinkit:sales_daily");
    await page.getByLabel("First day").fill("2026-10-01");
    await page.getByLabel("Last day").fill("2026-10-02");
    await page.getByLabel("Report file").setInputFiles({
      name: "blinkit.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(MALFORMED),
    });
    await page.getByRole("button", { name: "Upload report" }).click();
    const alert = page.getByRole("alert").filter({ hasText: "Nothing was imported" });
    await expect(alert).toContainText("2 of 2 rows were rejected");
    await expect(alert.getByRole("list", { name: "Rejected rows" }).getByRole("listitem")).toHaveCount(2);
    await expect(alert).toContainText("Row 2: Quantity Sold is not a whole number");
    await expect(alert).toContainText("Row 3: GMV is not a rupee amount");
    await expect(page.getByRole("region", { name: "Rows rejected", exact: true })).toContainText("Blinkit sales_daily");
    await expectNoAxeViolations(page);
    await page.screenshot({ path: `${shots}/upload-rejected.png`, fullPage: true });
  });
});

const SCREENS: readonly Screen[] = [
  { name: "marketplaces", path: marketplaces, title: "Marketplaces" },
  { name: "marketplaces-upload", path: upload, title: "Upload report" },
];

for (const theme of SHOT_THEMES) {
  for (const size of [
    { label: "desktop", width: 1440, height: 900 },
    { label: "390", width: 390, height: 844 },
  ]) {
    test(`marketplace screens, ${theme}, ${size.label}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: theme });
      await page.setViewportSize({ width: size.width, height: size.height });
      await signIn(page);
      for (const screen of SCREENS) await checkScreen(page, { screen, theme, ...size });
    });
  }
}

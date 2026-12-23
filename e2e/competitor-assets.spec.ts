import { expect, request, test, type Page } from "@playwright/test";
import postgres from "postgres";

const demo = "demo_home_textiles";
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47];

async function signIn(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: /Demo Admin/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Home" })).toBeVisible();
}

async function demoAdIds(): Promise<{ readonly total: number; readonly withAsset: string }> {
  const sql = postgres(process.env["DATABASE_URL"] ?? "", { max: 1, onnotice: () => undefined });
  try {
    const [counts] = await sql<{ ads: number; competitors: number; first: string }[]>`
      select count(*)::int as ads,
             count(distinct competitor_id)::int as competitors,
             (array_agg(id order by start_date, id) filter (where asset_ref is not null))[1]::text as first
      from core.competitor_ads where client_id = ${demo}`;
    if (counts === undefined || counts.competitors !== 4) throw new Error("demo competitors are not seeded");
    return { total: counts.ads, withAsset: counts.first };
  } finally {
    await sql.end({ timeout: 5 });
  }
}

test.describe("Competitor ad assets", () => {
  test("are served only to an authenticated Console session, never cached", async ({ page, baseURL }) => {
    const ads = await demoAdIds();
    expect(ads.total).toBeGreaterThanOrEqual(40);
    const assetPath = `/api/c/${demo}/competitor-ads/${ads.withAsset}/asset`;

    const anonymous = await request.newContext(baseURL === undefined ? {} : { baseURL });
    const refused = await anonymous.get(assetPath);
    expect(refused.status()).toBe(401);
    expect(refused.headers()["content-type"]).toContain("application/json");
    await anonymous.dispose();

    await signIn(page);
    const served = await page.request.get(assetPath);
    expect(served.status()).toBe(200);
    expect(served.headers()["content-type"]).toBe("image/png");
    expect(served.headers()["cache-control"]).toBe("private, no-store");
    expect([...(await served.body()).subarray(0, 4)]).toEqual(PNG_SIGNATURE);

    const otherClient = await page.request.get(`/api/c/e2e_missing/competitor-ads/${ads.withAsset}/asset`);
    expect(otherClient.status()).toBe(404);
    const unknownAd = await page.request.get(`/api/c/${demo}/competitor-ads/not-an-id/asset`);
    expect(unknownAd.status()).toBe(404);
  });
});

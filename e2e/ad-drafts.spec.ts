/// <reference lib="dom" />
import { execFileSync } from "node:child_process";
import { readFile, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import postgres from "postgres";
import { z } from "zod";
import { DEMO_META_ENV, E2E_MOCKS_PORT } from "./seed-demo.ts";

const shots = "test-results/screens/M5b";
const demo = "demo_home_textiles";
const mocks = `http://127.0.0.1:${E2E_MOCKS_PORT}`;
const media = `${mocks}/media`;
const DAY_MS = 86_400_000;
const writeLogSchema = z.object({
  writes: z.array(z.object({ method: z.string(), path: z.string(), body: z.unknown() })),
});
const statusBodySchema = z.object({ status: z.string() });
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC",
  "base64",
);

function database() {
  return postgres(process.env["DATABASE_URL"] ?? "", { max: 1, onnotice: () => undefined });
}

async function setGenerator(row: Record<string, string | number | boolean | null>) {
  const sql = database();
  await sql`delete from core.media_generator`;
  await sql`insert into core.media_generator ${sql(row)}`;
  await sql.end();
}

type GeneratorRow = Record<string, unknown>;
let savedGenerator: readonly GeneratorRow[] = [];

function assetRoot(): string | null {
  if ((process.env["BACKUP_S3_BUCKET"] ?? "").trim() !== "") return null;
  const dir = (process.env["ASSET_LOCAL_DIR"] ?? "").trim();
  return dir === "" ? join(homedir(), ".citeladder", "assets") : dir;
}

async function clearDrafts() {
  const sql = database();
  const refs = await sql<{ storage_ref: string }[]>`select storage_ref from core.ad_assets where client_id = ${demo}`;
  await sql`delete from core.ad_draft_items where client_id = ${demo}`;
  await sql`delete from core.ad_assets where client_id = ${demo}`;
  await sql`delete from core.ad_drafts where client_id = ${demo}`;
  await sql`delete from core.action_events where client_id = ${demo} and action_id in
    (select id from core.actions where client_id = ${demo} and fingerprint like 'launch_ads:%')`;
  await sql`delete from core.actions where client_id = ${demo} and fingerprint like 'launch_ads:%'`;
  await sql.end();
  const root = assetRoot();
  if (root !== null) await Promise.all(refs.map((row) => rm(join(root, row.storage_ref), { force: true })));
}

async function saveGenerator() {
  const sql = database();
  savedGenerator = await sql<GeneratorRow[]>`select * from core.media_generator`;
  await sql`delete from core.media_generator`;
  await sql.end();
  await clearDrafts();
}

async function restoreGenerator() {
  await clearDrafts();
  const sql = database();
  await sql`delete from core.media_generator`;
  for (const row of savedGenerator) await sql`insert into core.media_generator ${sql(row as Record<string, string>)}`;
  await sql.end();
}

async function signIn(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: /Demo Admin/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Home" })).toBeVisible();
}

async function expectNoAxeViolations(page: Page) {
  await expect(page).toHaveTitle(/\S/);
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations.map((violation) => `${violation.id}: ${violation.help}`)).toEqual([]);
}

async function recordedClip(page: Page): Promise<Buffer> {
  const data = await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 320;
    canvas.height = 320;
    const context = canvas.getContext("2d");
    const recorder = new MediaRecorder(canvas.captureStream(20), { mimeType: "video/webm" });
    const chunks: Blob[] = [];
    recorder.addEventListener("dataavailable", (event) => chunks.push(event.data));
    const stopped = new Promise((resolve) => recorder.addEventListener("stop", resolve, { once: true }));
    recorder.start();
    for (let frame = 0; frame < 20; frame += 1) {
      if (context !== null) {
        context.fillStyle = `hsl(${frame * 18} 60% 60%)`;
        context.fillRect(0, 0, 320, 320);
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    recorder.stop();
    await stopped;
    const bytes = new Uint8Array(await new Blob(chunks).arrayBuffer());
    return btoa(Array.from(bytes, (byte) => String.fromCodePoint(byte)).join(""));
  });
  return Buffer.from(data, "base64");
}

function sweepDemoActions(at: Date) {
  execFileSync(
    "pnpm",
    [
      "--filter",
      "@citeladder/worker",
      "exec",
      "node",
      "--env-file-if-exists=../../.env",
      "src/bin/seed-demo.ts",
      "--sweep",
      "--at",
      at.toISOString(),
    ],
    { stdio: "pipe", timeout: 120_000, env: { ...process.env, ...DEMO_META_ENV, AGENT_RUNTIME: "fake" } },
  );
}

async function metaWrites(): Promise<string[]> {
  const response = await fetch(`${mocks}/_admin/log?prefix=/meta`);
  return writeLogSchema.parse(await response.json()).writes.map((write) => {
    if (write.path.endsWith("/advideos")) return "video";
    if (write.path.endsWith("/adimages")) return "image";
    if (write.path.endsWith("/adcreatives")) return "creative";
    if (write.path.endsWith("/ads")) return `ad ${statusBodySchema.parse(write.body).status}`;
    return `update ${statusBodySchema.parse(write.body).status}`;
  });
}

const caps = { monthly_count_cap: 3, monthly_paise_cap: 50_000, cost_per_generation_paise: 5_000, enabled: true };

test.describe.configure({ mode: "serial" });

test.describe("Ad drafts on the demo client", () => {
  test.use({ viewport: { width: 1440, height: 900 } });
  let draftUrl = "";

  test.beforeAll(saveGenerator);
  test.afterAll(restoreGenerator);
  test.afterAll(async () => {
    await fetch(`${mocks}/_admin/scenario/default`, { method: "POST" });
  });

  test("a draft gets AI copy, an uploaded visual and a paused ad with no Generate control", async ({ page }) => {
    await signIn(page);
    await page.goto(`/c/${demo}/creatives`);
    await page.getByRole("button", { name: "New ad draft" }).click();
    const dialog = page.getByRole("dialog", { name: "New ad draft" });
    await dialog.getByRole("button", { name: "Create draft" }).click();
    await expect(dialog.getByText("Write what the ads should say and to whom.")).toBeVisible();
    await dialog.getByLabel("Brief").fill("Cotton AC blankets that stay cool on summer nights.");
    await dialog.getByLabel("Ad set id").fill("120000002001");
    await dialog.getByRole("button", { name: "Create draft" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "Cotton AC blankets that stay cool on summer nights.",
    );
    draftUrl = new URL(page.url()).pathname;
    await expect(page.getByText("Automatic placements · Ad set 120000002001 · Ads start paused")).toBeVisible();
    await expect(page.getByRole("button", { name: "Generate" })).toHaveCount(0);
    await expect(page.getByLabel("Direction for the prompt")).toHaveCount(0);

    await page.getByRole("button", { name: "Write copy with AI" }).click();
    for (const field of ["Primary text", "Headline", "Description"]) {
      await expect(page.getByRole("region", { name: field, exact: true }).getByRole("listitem")).toHaveCount(3);
    }
    await expect(page.getByRole("region", { name: "Primary text", exact: true })).toContainText(
      "Cotton AC blankets that stay cool on summer nights.",
    );

    await page.getByLabel("Upload visuals").setInputFiles({ name: "blanket.png", mimeType: "image/png", buffer: PNG });
    await expect(page.getByRole("listitem", { name: "Visual 1" })).toContainText("Uploaded");
    await page.getByLabel("Destination URL").fill("https://demo-home-textiles.example/products/ac-blanket");
    await page.getByRole("button", { name: "Add ad" }).click();
    const row = page.getByRole("region", { name: "Ads in this draft" }).getByRole("row").nth(1);
    await expect(row).toContainText("Not enough history");
    await expect(row).toContainText("7 past ads with matched orders, 20 needed");
    await expect(row).toContainText("Not launched");
    await expect(page.getByRole("heading", { name: "Ads (1)" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Export Google RSA CSV" })).toBeVisible();
    await expectNoAxeViolations(page);
    await page.screenshot({ path: `${shots}/ad-draft-light.png`, fullPage: true });
  });

  test("a video gets its cover from the browser and can join the draft; one with no cover asks for it", async ({
    page,
  }) => {
    await signIn(page);
    await page.goto(draftUrl);
    await page.getByLabel("Upload visuals").setInputFiles([
      { name: "reel.webm", mimeType: "video/webm", buffer: await recordedClip(page) },
      { name: "unreadable.mp4", mimeType: "video/mp4", buffer: Buffer.from("not a playable video") },
    ]);
    const reel = page.getByRole("listitem", { name: "Visual 2" });
    await expect(reel).toContainText("reel.webm");
    await expect(reel).not.toContainText("Needs a cover image");
    const poster = await reel.locator("video").getAttribute("poster");
    expect((await page.request.get(poster ?? "")).headers()["content-type"]).toBe("image/jpeg");
    const unreadable = page.getByRole("listitem", { name: "Visual 3" });
    await expect(unreadable).toContainText("Needs a cover image before it can launch");
    await unreadable
      .getByLabel("Add the cover of Visual 3")
      .setInputFiles({ name: "cover.png", mimeType: "image/png", buffer: PNG });
    await expect(unreadable).not.toContainText("Needs a cover image");
    await page.getByRole("radio", { name: "Visual 2" }).check();
    await page.getByLabel("Destination URL").fill("https://demo-home-textiles.example/products/ac-blanket");
    await page.getByRole("button", { name: "Add ad" }).click();
    await expect(page.getByRole("heading", { name: "Ads (2)" })).toBeVisible();
    await expectNoAxeViolations(page);
    await page.screenshot({ path: `${shots}/ad-draft-video-light.png`, fullPage: true });
  });

  test("a sheet adds ads across ad sets only when every row and every ad set is right", async ({ page }) => {
    await fetch(`${mocks}/_admin/scenario/demo`, { method: "POST" });
    await signIn(page);
    await page.goto(draftUrl);
    const open = page.getByRole("button", { name: "Import ad sheet" });
    await open.click();
    const dialog = page.getByRole("dialog", { name: "Import ad sheet" });
    const download = page.waitForEvent("download");
    await dialog.getByRole("link", { name: "Download a sheet for these visuals" }).click();
    const template = await readFile(await (await download).path(), "utf8");
    const [head = "", first = ""] = template.split("\r\n");
    expect(first).toContain("meta:120000002001,blanket.png");

    const upload = async (rows: readonly string[]) => {
      const buffer = Buffer.from([head, ...rows].join("\r\n"));
      await dialog.getByLabel("Ad sheet").setInputFiles({ name: "ads.csv", mimeType: "text/csv", buffer });
      await dialog.getByRole("button", { name: "Import ads" }).click();
    };
    const row = first.endsWith(",") ? `${first}https://demo-home-textiles.example/products/ac-blanket` : first;
    await upload([row, row.replace("blanket.png", "lost.png"), row]);
    await expect(dialog.getByText("No ads were added. Fix these rows and upload the sheet again.")).toBeVisible();
    await expect(dialog.getByRole("listitem")).toHaveText([
      'Row 3: visual "lost.png" is not an accepted visual in this draft. Upload it first.',
      "Row 4: the same ad is already on row 2.",
    ]);
    await expectNoAxeViolations(page);
    await page.screenshot({ path: `${shots}/ad-sheet-problems.png` });

    await upload([row, row.replace("meta:120000002001", "meta:999999999999")]);
    await expect(dialog.getByRole("listitem")).toHaveText(["Row 3: ad set 999999999999 does not exist in Meta."]);
    await expect(page.getByRole("heading", { name: "Ads (2)", includeHidden: true })).toBeAttached();

    const sheet = [
      row,
      row.replace(/^.*meta:120000002001/, "meta:120000001002,meta:120000002002"),
      row.replace("blanket.png", "reel.webm"),
    ];
    await page.route(
      "**/ad-drafts/*/sheet",
      async (route) => {
        await route.fetch();
        await route.abort();
      },
      { times: 1 },
    );
    await upload(sheet);
    await expect(dialog.getByText("upload the same sheet again: no ad is added twice")).toBeVisible();
    await upload(sheet);
    await expect(dialog.getByRole("status")).toContainText("Added 3 ads in 2 ad sets. Meta confirmed every ad set.");
    await dialog.getByRole("button", { name: "Done" }).click();
    await expect(page.getByRole("heading", { name: "Ads (5)" })).toBeVisible();
    await page
      .getByRole("button", { name: /^Remove the ad/ })
      .first()
      .click();
    await expect(page.getByRole("heading", { name: "Ads (4)" })).toBeVisible();
    await expectNoAxeViolations(page);
    await page.screenshot({ path: `${shots}/ad-draft-sheet-light.png`, fullPage: true });
  });

  test("Generate with mock api and mcp generators returns AI-marked candidates and counts against the cap", async ({
    page,
  }) => {
    await setGenerator({
      id: 1,
      kind: "api",
      endpoint: media,
      tool: null,
      model: "mock-image-1",
      secret_ref: "MEDIA_GENERATOR_API_KEY",
      ...caps,
    });
    await signIn(page);
    await page.goto(draftUrl);
    await expect(page.getByText("0 of 3 generations this month · ₹0 of ₹500")).toBeVisible();
    await page.getByRole("button", { name: "Generate" }).click();
    await expect(page.getByText("2 candidates arrived. Accept the ones to use.")).toBeVisible();
    await expect(page.getByText("2 of 3 generations this month · ₹100 of ₹500")).toBeVisible();
    const generated = page.getByRole("listitem").filter({ hasText: "AI-generated" });
    await expect(generated).toHaveCount(2);
    await expect(generated.first()).toContainText("mock-image-1");
    await generated.first().getByRole("button", { name: "Accept" }).click();
    await expect(generated.first()).toContainText("Accepted");

    await setGenerator({
      id: 1,
      kind: "mcp",
      endpoint: `${media}/mcp`,
      tool: "generate_image",
      model: "mock-mcp-image",
      secret_ref: "MEDIA_GENERATOR_TOKEN",
      ...caps,
    });
    await page.reload();
    await page.getByLabel("Direction for the prompt").fill("Morning light on a balcony.");
    await page.getByRole("button", { name: "Generate" }).click();
    await expect(page.getByText("1 candidate arrived. Accept it to use it.")).toBeVisible();
    await expect(page.getByRole("listitem").filter({ hasText: "mock-mcp-image" })).toContainText("AI-generated");
    await expect(page.getByText("3 of 3 generations this month · ₹150 of ₹500")).toBeVisible();
    await expect(page.getByRole("button", { name: "Generate" })).toBeDisabled();
    await expect(page.getByText("This client reached its monthly generation cap.")).toBeVisible();
    await expectNoAxeViolations(page);
    await page.screenshot({ path: `${shots}/ad-draft-generator-light.png`, fullPage: true });
  });

  test("Runway makes one vertical video from a chosen picture and it waits for acceptance", async ({ page }) => {
    await setGenerator({
      id: 1,
      kind: "runway",
      endpoint: `${media}/runway`,
      tool: null,
      model: "gen4.5",
      seconds: 5,
      secret_ref: "MEDIA_GENERATOR_API_KEY",
      ...caps,
      monthly_count_cap: 10,
    });
    await signIn(page);
    await page.goto("/admin");
    await page.getByRole("tab", { name: "Service keys" }).click();
    const videos = page.getByRole("region", { name: "AI videos" });
    await expect(videos).toContainText(
      "On with gen4.5: 5-second videos, up to 10 and ₹500 for each client in a month.",
    );
    await videos.getByRole("button", { name: "Change" }).click();
    const setup = page.getByRole("dialog", { name: "Set up AI videos with Runway" });
    await setup.getByLabel("Seconds in each video").fill("12");
    await setup.getByRole("button", { name: "Save" }).click();
    await expect(setup.getByText("Enter a length this model makes, shown next to its name.")).toBeVisible();
    await expectNoAxeViolations(page);
    await page.screenshot({ path: `${shots}/admin-runway-light.png` });
    await setup.getByLabel("Seconds in each video").fill("6");
    await setup.getByRole("button", { name: "Save" }).click();
    await expect(videos).toContainText("6-second videos");

    await page.goto(draftUrl);
    await expect(page.getByText("Makes one vertical 6-second video for ₹50.")).toBeVisible();
    await page.getByLabel("Start from a picture").selectOption({ index: 1 });
    await page.getByRole("button", { name: "Generate" }).click();
    await expect(page.getByText("1 candidate arrived. Accept it to use it.")).toBeVisible({ timeout: 25_000 });
    const video = page.getByRole("listitem").filter({ hasText: "gen4.5" });
    await expect(video).toContainText("AI-generated");
    await expect
      .poll(() => video.locator("video").evaluate((node: HTMLVideoElement) => node.videoWidth))
      .toBeGreaterThan(0);
    await expect(video.getByRole("button", { name: "Accept" })).toBeVisible();

    await page.getByLabel("Direction for the prompt").fill("unsafe scene");
    await page.getByRole("button", { name: "Generate" }).click();
    await expect(page.getByText("Runway still charged 60 credits.")).toBeVisible({ timeout: 25_000 });
    await expectNoAxeViolations(page);
    await page.screenshot({ path: `${shots}/ad-draft-runway-light.png`, fullPage: true });

    await page.goto("/admin");
    await page.getByRole("tab", { name: "Service keys" }).click();
    await videos.getByRole("button", { name: "More for AI videos" }).click();
    await page.getByRole("menuitem", { name: "Turn off" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Turn off" }).click();
    await expect(videos).toContainText("Off. With your own Runway account");
    await page.goto(draftUrl);
    await expect(page.getByRole("button", { name: "Generate" })).toHaveCount(0);
  });

  test.describe("dark theme", () => {
    test.use({ colorScheme: "dark" });

    test("the draft and the Creatives drafts table are axe clean", async ({ page }) => {
      await signIn(page);
      await page.goto(draftUrl);
      await expect(page.getByRole("heading", { name: "Ads (4)" })).toBeVisible();
      await page.getByRole("heading", { name: "Ads (4)" }).scrollIntoViewIfNeeded();
      await expectNoAxeViolations(page);
      await page.screenshot({ path: `${shots}/ad-draft-dark.png`, fullPage: true });
      await page.goto(`/c/${demo}/creatives`);
      const drafts = page.getByRole("region", { name: "Ad drafts" });
      await expect(drafts.getByRole("row").nth(1)).toContainText("Cotton AC blankets");
      await expectNoAxeViolations(page);
      await page.screenshot({ path: `${shots}/creatives-drafts-dark.png`, fullPage: true });
    });
  });

  test("Send for approval, approve, then the sweep creates the ad paused, activates it on mock Meta and measures it", async ({
    page,
  }) => {
    const loaded = await fetch(`${mocks}/_admin/scenario/demo`, { method: "POST" });
    expect(loaded.ok).toBe(true);
    await signIn(page);
    await page.goto(draftUrl);
    await page.getByRole("button", { name: "Send 4 ads for approval" }).click();
    await expect(page.getByText("In review: ads can no longer be added to this draft.")).toBeVisible();
    await page.getByRole("link", { name: "Open the launch Action" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Launch 4 ads in 2 ad sets on Meta" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Proposed change" })).toContainText(
      "4 ads, created paused, then activated",
    );
    const decision = page.getByRole("region", { name: "Decision" });
    await expect(decision).toContainText("To review");
    await expect(page.getByRole("region", { name: "Sent for approval" })).toContainText("Ad draft · ");
    await expectNoAxeViolations(page);
    await page.screenshot({ path: `${shots}/ad-launch-review-light.png`, fullPage: true });
    await decision.getByRole("button", { name: "Approve" }).click();
    await expect(decision).toContainText("Approved. Waiting to be applied.");

    const launchedAt = new Date();
    sweepDemoActions(launchedAt);
    expect(await metaWrites()).toEqual([
      "video",
      "image",
      "creative",
      "ad PAUSED",
      "image",
      "creative",
      "ad PAUSED",
      "creative",
      "ad PAUSED",
      "creative",
      "ad PAUSED",
      ...Array.from({ length: 4 }, () => "update ACTIVE"),
    ]);
    await page.reload();
    await expect(decision).toContainText(/Measuring until/);
    await page.goto(draftUrl);
    const row = page.getByRole("region", { name: "Ads in this draft" }).getByRole("row").nth(1);
    await expect(row).toContainText("Active");
    await expect(page.getByText("Launched: ads can no longer be added to this draft.")).toBeVisible();

    sweepDemoActions(new Date(launchedAt.getTime() + 15 * DAY_MS));
    await page.getByRole("link", { name: "Open the launch Action" }).click();
    await expect(decision).toContainText(/Measured with a gain\. See the timeline\.|Measured without a clear gain\./);
    const timeline = page.getByRole("region", { name: "Timeline" });
    await expect(timeline).toContainText("measured on matched revenue");
    await expect(timeline).toContainText(/Change applied.*Approved.*Sent for approval from an ad draft/);
    await expectNoAxeViolations(page);
    await page.screenshot({ path: `${shots}/ad-launch-measured-light.png`, fullPage: true });
  });
});

import { defineConfig, devices } from "@playwright/test";

const ci = Boolean(process.env["CI"]);
const port = process.env["CONSOLE_PORT"] ?? "3000";
const externalBaseUrl = process.env["CONSOLE_BASE_URL"];
const chromiumPath = process.env["PW_CHROMIUM_PATH"];

const chromium = {
  ...devices["Desktop Chrome"],
  deviceScaleFactor: 1,
  ...(chromiumPath ? { launchOptions: { executablePath: chromiumPath } } : {}),
};
const SCREENS = /\/final-screens\.spec\.ts$/;
const DEMO_WRITERS = /\/(skills|ad-drafts|page-fixes)\.spec\.ts$/;
const AFTER_WRITERS = /\/final-reports\.spec\.ts$/;

export default defineConfig({
  testDir: "e2e",
  globalSetup: "./e2e/seed-demo.ts",
  forbidOnly: ci,
  retries: ci ? 1 : 0,
  reporter: ci ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: externalBaseUrl ?? `http://localhost:${port}`,
    trace: "retain-on-failure",
  },
  projects: [
    { name: "chromium", testIgnore: [SCREENS, DEMO_WRITERS, AFTER_WRITERS], use: chromium },
    { name: "screens", testMatch: SCREENS, use: chromium },
    { name: "demo-writers", testMatch: DEMO_WRITERS, dependencies: ["chromium", "screens"], use: chromium },
    { name: "after-writers", testMatch: AFTER_WRITERS, dependencies: ["demo-writers"], use: chromium },
  ],
  ...(externalBaseUrl
    ? {}
    : {
        webServer: {
          command: `pnpm --filter @citeladder/console build && pnpm --filter @citeladder/console exec next start -p ${port}`,
          url: `http://localhost:${port}/ui`,
          reuseExistingServer: !ci,
          timeout: 240_000,
          env: {
            NEXT_TELEMETRY_DISABLED: "1",
            AUTH_MODE: process.env["AUTH_MODE"] ?? "dev",
            CREATOR_CONTACT_KEY: process.env["CREATOR_CONTACT_KEY"] ?? "dev-only-creator-contact-key",
            APP_ENCRYPTION_KEY: "e2e-only-app-encryption-key",
          },
        },
      }),
});

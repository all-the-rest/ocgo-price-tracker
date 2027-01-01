// Playwright config for browser runtime / console-error checks.
//
// Separate from the assertion-free screenshot set (`playwright.screenshots.config.ts`)
// and from the contrast matrix (`playwright.contrast.config.ts`): this suite
// loads the built dist in Chromium and fails on any console.error or uncaught
// pageerror, catching JS runtime errors that build + `pnpm smoke` cannot see.
// Own port (5179) and own report/output dirs; runs in CI after the smoke step.
import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/console-errors",
  testMatch: "**/*.spec.ts",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  workers: 1,
  timeout: 60000,
  reporter: [
    ["list"],
    ["html", { open: "never", outputFolder: "playwright-report/console-errors" }],
  ],
  use: {
    baseURL: "http://127.0.0.1:5179",
    trace: "off",
    video: "off",
  },
  webServer: {
    command: `${process.env.CI ? "" : "pnpm build && "}pnpm preview --port 5179 --strictPort --host 127.0.0.1`,
    url: "http://127.0.0.1:5179",
    reuseExistingServer: false,
    timeout: 180000,
  },
  outputDir: "test-results/console-errors",
  projects: [{ name: "Desktop Chrome", use: { ...devices["Desktop Chrome"] } }],
});

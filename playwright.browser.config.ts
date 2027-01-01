// Playwright config for the post-build browser smoke suite.
//
// Separate from the ui-review screenshot set (which runs against `pnpm dev`
// and asserts nothing) and from the color-contrast matrix: this one runs
// against the prerendered `dist/` via `vite preview` and fails on any
// console error or uncaught page error. Catches JS runtime errors that
// `pnpm build` + `pnpm smoke` (HTTP-only) cannot see.
// Run via `pnpm test:browser` (builds first, then `vite preview`).
import { defineConfig, devices } from "@playwright/test";

const PORT = 4176;

export default defineConfig({
  testDir: "./tests/browser",
  testMatch: "**/*.spec.ts",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: 2,
  timeout: 60000,
  reporter: [["list"]],
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    trace: "off",
    video: "off",
  },
  webServer: {
    command: `pnpm build && pnpm preview --port ${PORT} --strictPort --host 127.0.0.1`,
    url: `http://127.0.0.1:${PORT}`,
    reuseExistingServer: !process.env.CI,
    timeout: 180000,
  },
  projects: [{ name: "Desktop Chrome", use: { ...devices["Desktop Chrome"] } }],
});

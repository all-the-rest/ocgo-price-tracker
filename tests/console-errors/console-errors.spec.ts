// Browser runtime guard: load every main route in real Chromium and fail on
// console.error or uncaught pageerror. Complements `pnpm smoke` (HTTP/dist only)
// and stays outside the assertion-free screenshot suite.
import { expect, test } from "@playwright/test";

const ROUTES = ["/", "/de/", "/allowances/", "/de/allowances/", "/models/", "/de/models/"] as const;

for (const route of ROUTES) {
  test(`no console errors or pageerrors on ${route}`, async ({ page }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];

    // Attach before navigation so errors during hydration are captured too.
    page.on("console", (msg) => {
      if (msg.type() === "error") {
        const { url, lineNumber } = msg.location();
        consoleErrors.push(`${msg.text()} (${url}:${lineNumber})`);
      }
    });
    page.on("pageerror", (error) => {
      pageErrors.push(error.stack ?? error.message);
    });

    await page.goto(route);
    await page.waitForLoadState("networkidle");
    // Give deferred hydration / async rendering a moment to surface errors.
    await page.waitForTimeout(300);

    expect(consoleErrors, `console.error on ${route}:\n${consoleErrors.join("\n")}`).toEqual([]);
    expect(pageErrors, `pageerror on ${route}:\n${pageErrors.join("\n")}`).toEqual([]);
  });
}

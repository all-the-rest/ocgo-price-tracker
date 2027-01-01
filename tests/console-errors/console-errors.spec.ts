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

    const response = await page.goto(route);
    expect(response?.status(), `${route} HTTP status`).toBe(200);
    await expect(page.locator("html")).toHaveAttribute("lang", route.startsWith("/de/") ? "de" : "en");
    await page.waitForLoadState("networkidle");
    // Give deferred hydration / async rendering a moment to surface errors.
    await page.waitForTimeout(300);

    expect(consoleErrors, `console.error on ${route}:\n${consoleErrors.join("\n")}`).toEqual([]);
    expect(pageErrors, `pageerror on ${route}:\n${pageErrors.join("\n")}`).toEqual([]);
  });
}

// Resolve a genuine model route from the prerendered overview, without hard-coded slugs.
for (const locale of ["en", "de"] as const) {
  test(`model detail (${locale}) has no console or page errors`, async ({ page }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") {
        const { url, lineNumber } = msg.location();
        consoleErrors.push(`${msg.text()} (${url}:${lineNumber})`);
      }
    });
    page.on("pageerror", (error) => pageErrors.push(error.stack ?? error.message));
    const prefix = locale === "de" ? "/de/models/" : "/models/";
    const overview = await page.goto(prefix);
    expect(overview?.status(), `${prefix} HTTP status`).toBe(200);
    const detailPath = await page.locator(`a[href^="${prefix}"]`).evaluateAll((anchors, pathPrefix) =>
      anchors
        .map((anchor) => new URL((anchor as HTMLAnchorElement).href).pathname)
        .find((path) => path.startsWith(pathPrefix) && path.slice(pathPrefix.length).split("/").filter(Boolean).length === 1),
      prefix,
    );
    expect(detailPath, "model overview links to a model detail page").toBeTruthy();
    const detail = await page.goto(detailPath!);
    expect(detail?.status(), `${detailPath} HTTP status`).toBe(200);
    await expect(page.locator("html")).toHaveAttribute("lang", locale);
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(300);
    expect(consoleErrors, `console.error on ${detailPath}:\n${consoleErrors.join("\n")}`).toEqual([]);
    expect(pageErrors, `pageerror on ${detailPath}:\n${pageErrors.join("\n")}`).toEqual([]);
  });
}

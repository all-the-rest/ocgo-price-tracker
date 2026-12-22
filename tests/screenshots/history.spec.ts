// Modell-Verlauf: Screenshots der Detailseite (de/en, hell/dunkel, Desktop/Mobil
// über die Projects) plus funktionale Prüfung von Filter und Plan-Umschaltung.
// Die Detail-URL wird aus der Übersicht abgeleitet (kein Pin auf generierte Namen).
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import path from "node:path";
import process from "node:process";
import { uiReviewConfig } from "./ui-review.config";

const out = (state: string, viewport: string, file: string) =>
  path.resolve(process.cwd(), uiReviewConfig.outputDir, state, viewport, file);

const viewportFor = (projectName: string) => (projectName === "Mobile Chrome" ? "mobile" : "desktop");

async function captureSections(page: Page, viewport: string, name: string): Promise<void> {
  const step = await page.evaluate(() => Math.round(window.innerHeight * 0.8));
  const max = await page.evaluate(() => document.body.scrollHeight - window.innerHeight);
  let y = 0;
  let i = 0;
  for (;;) {
    await page.evaluate((yy) => window.scrollTo(0, yy), y);
    await page.waitForTimeout(150);
    await page.screenshot({ path: out("filled", viewport, `${name}-sec${i}.png`), fullPage: false });
    if (y >= max) break;
    i += 1;
    y = Math.min(max, y + step);
  }
  await page.evaluate(() => window.scrollTo(0, 0));
}

for (const lang of ["en", "de"] as const) {
  for (const theme of ["light", "dark"] as const) {
    test(`history detail (${lang}, ${theme})`, { tag: ["@screenshot"] }, async ({ page }, testInfo) => {
      const viewport = viewportFor(testInfo.project.name);
      const prefix = lang === "de" ? "/de" : "";
      await page.goto(`${prefix}/models/?theme=${theme}`);
      await page.waitForLoadState("networkidle");
      await expect(page.getByRole("main")).toBeVisible();
      const link = page.locator('tbody tr a[href*="/models/"]').first();
      await expect(link).toBeVisible();
      const href = await link.getAttribute("href");
      expect(href).toBeTruthy();

      await page.goto(href!);
      await page.waitForLoadState("networkidle");
      await expect(page.getByRole("main")).toBeVisible();
      await expect(page.locator('[data-testid^="history-chart-"]').first()).toBeVisible();
      await expect(page.locator("script#history-series")).toHaveCount(1);

      const name = `history-detail-${lang}-${theme}`;
      await page.screenshot({ path: out("filled", viewport, `${name}.png`), fullPage: true });
      await captureSections(page, viewport, name);
    });
  }
}

test("overview filter and detail plan switch work after hydration", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "Desktop Chrome", "one viewport is enough for behavior");
  await page.goto("/models/?lang=en");
  await page.waitForLoadState("networkidle");
  await expect(page.locator("tbody tr").first()).toBeVisible();

  const all = await page.locator("tbody tr").count();
  await page.getByRole("button", { name: /^Historical/ }).click();
  const historical = await page.locator("tbody tr").count();
  expect(historical).toBeLessThan(all);
  expect(await page.locator('tbody tr[data-current="1"]').count()).toBe(0);

  await page.locator('tbody tr a[href*="/models/"]').first().click();
  await page.waitForLoadState("networkidle");
  const allowance = page.locator('[data-testid="history-chart-allowance"]');
  await expect(allowance).toBeVisible();

  const tabs = page.locator('[data-testid="history-plan-tabs"] [role="tab"]');
  const tabCount = await tabs.count();
  expect(tabCount).toBeGreaterThan(1);
  const before = (await allowance.textContent()) ?? "";
  await tabs.nth(1).click();
  await expect(tabs.nth(1)).toHaveAttribute("aria-selected", "true");
  await expect(tabs.nth(0)).toHaveAttribute("aria-selected", "false");
  const after = (await allowance.textContent()) ?? "";
  // Bei nur einem Plan rendert "Alle Pläne" dieselbe Serie wie der Plan-Tab;
  // die Textänderung ist dann keine gültige Erwartung.
  if (tabCount > 2) expect(after).not.toBe(before);
});

import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";

const viewports = [320, 334, 335, 375, 639, 640] as const;
const routes = [
  {
    path: "/",
    list: "List price",
    fullPrefix: "Full",
    paidPrefix: "What you pay",
  },
  {
    path: "/de/",
    list: "Listenpreis",
    fullPrefix: "Volles",
    paidPrefix: "Was du zahlst",
  },
] as const;
const { plans } = JSON.parse(
  readFileSync(path.resolve(process.cwd(), "data/latest.json"), "utf8"),
) as {
  plans: { id: string; creditsMonthly: number | null; priceMonthly: number }[];
};

test("price controls do not cause page overflow at narrow mobile widths", async ({ page }, testInfo) => {
  expect(plans.length, "current data includes plans to exercise").toBeGreaterThan(0);

  for (const route of routes) {
    for (const [planIndex, plan] of plans.entries()) {
      await page.goto(`${route.path}?plan=${encodeURIComponent(plan.id)}`);
      const prices = page.locator("#prices");
      await expect(prices).toBeVisible();

      const tabs = page.getByRole("tablist").first().getByRole("tab");
      await expect(tabs).toHaveCount(plans.length);
      await expect(tabs.nth(planIndex)).toHaveAttribute("aria-selected", "true");

      for (const width of viewports) {
        await page.setViewportSize({ width, height: 900 });
        const listButton = prices.getByRole("button", { name: route.list, exact: true });
        const fullButton = prices.getByRole("button", { name: new RegExp(`^${route.fullPrefix}`) });
        const paidButton = prices.getByRole("button", { name: new RegExp(`^${route.paidPrefix}`) });
        await expect(listButton).toBeVisible();
        await expect(fullButton).toBeVisible();
        await expect(paidButton).toBeVisible();
        await expect(paidButton).toContainText(`$${plan.priceMonthly}`);
        if (plan.creditsMonthly === null) {
          await expect(fullButton).toBeDisabled();
        } else {
          await expect(fullButton).toContainText(`$${plan.creditsMonthly}`);
        }

        const priceBasis = prices.locator(".join").first();
        const expectLayoutFits = async (basisState: string) => {
          const geometry = await page.evaluate(() => ({
            viewport: window.innerWidth,
            document: document.documentElement.scrollWidth,
          }));
          expect(geometry.viewport, "Playwright viewport uses requested CSS width").toBe(width);
          expect(
            geometry.document,
            `${route.path} plan ${plan.id} ${basisState} should fit in ${width}px viewport`,
          ).toBeLessThanOrEqual(width);

          const bounds = await priceBasis.boundingBox();
          expect(bounds, `${basisState} controls have a visible box`).not.toBeNull();
          expect(bounds!.x, `${basisState} controls stay inside the left viewport edge`).toBeGreaterThanOrEqual(0);
          expect(
            bounds!.x + bounds!.width,
            `${basisState} controls stay inside the right viewport edge`,
          ).toBeLessThanOrEqual(width);
        };

        if (width === 320 && planIndex === 0) {
          await priceBasis.locator("xpath=..").screenshot({
            path: testInfo.outputPath(`basis-${route.path === "/" ? "en" : "de"}-320.png`),
          });
        }

        if (plan.creditsMonthly === null) {
          await expect(fullButton).toBeDisabled();
          await expectLayoutFits("disabled full");
        } else {
          await fullButton.click();
          expect(new URL(page.url()).searchParams.get("basis"), "full basis remains interactive").toBeNull();
          await expectLayoutFits("full");
        }
        await listButton.click();
        expect(new URL(page.url()).searchParams.get("basis"), "list basis remains interactive").toBe("list");
        await expectLayoutFits("list");
        await paidButton.click();
        expect(new URL(page.url()).searchParams.get("basis"), "paid basis remains interactive").toBe("paid");
        await expectLayoutFits("paid");
      }

      const selectedPlan = new URL(page.url()).searchParams.get("plan");
      expect(selectedPlan, "plan query remains selected after basis changes").toBe(
        plan.id === "go" ? null : plan.id,
      );
    }

    const tableScrollers = page.locator("#prices div.overflow-x-auto:has(table)");
    const scrollerCount = await tableScrollers.count();
    expect(scrollerCount, "price tables keep their horizontal scrollers").toBeGreaterThan(0);
    for (let i = 0; i < scrollerCount; i++) {
      await expect(tableScrollers.nth(i)).toHaveCSS("overflow-x", "auto");
    }
  }
});

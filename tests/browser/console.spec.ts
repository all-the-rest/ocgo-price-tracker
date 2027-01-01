// Permanent post-build browser suite (runs against prerendered `dist/`).
//
// Loads every public route in a real browser and fails on any console error
// or uncaught page error — the failure mode that `pnpm build` + `pnpm smoke`
// (HTTP-only) cannot see. Run: `pnpm test:browser`.
import { expect, test } from "@playwright/test";

const ROUTES: Array<{ path: string; lang: "en" | "de" }> = [
  { path: "/", lang: "en" },
  { path: "/de/", lang: "de" },
  { path: "/allowances/", lang: "en" },
  { path: "/de/allowances/", lang: "de" },
  { path: "/models/", lang: "en" },
  { path: "/de/models/", lang: "de" },
];

for (const route of ROUTES) {
  test(`loads ${route.path} without console or page errors`, async ({ page }) => {
    const problems: string[] = [];
    page.on("console", (m) => {
      if (m.type() === "error") problems.push(`console.error: ${m.text()}`);
    });
    page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));

    const res = await page.goto(route.path, { waitUntil: "load" });
    expect(res?.status(), `${route.path} HTTP status`).toBe(200);
    await expect(page.locator("html")).toHaveAttribute("lang", route.lang);
    // Let deferred hydration / async work settle before judging.
    await page.waitForTimeout(1000);

    expect(problems, problems.join("\n")).toEqual([]);
  });
}

test("model detail page loads without console or page errors", async ({ page }) => {
  const problems: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") problems.push(`console.error: ${m.text()}`);
  });
  page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));

  await page.goto("/models/", { waitUntil: "load" });
  const detailPath = await page.locator('a[href^="/models/"]').evaluateAll((anchors) =>
    anchors
      .map((anchor) => new URL((anchor as HTMLAnchorElement).href).pathname)
      .find((path) => path.replace(/^\/de/, "").split("/").filter(Boolean).length === 2),
  );
  expect(detailPath, "model overview links to a model detail page").toBeTruthy();
  await page.goto(detailPath!, { waitUntil: "load" });
  await page.waitForTimeout(1000);

  expect(problems, problems.join("\n")).toEqual([]);
});

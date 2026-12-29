import { test, before } from "node:test";
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "vite";
import solid from "vite-plugin-solid";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "tests", ".ssr-history-render");
let ssr;

before(async () => {
  await build({
    configFile: false,
    root: ROOT,
    logLevel: "error",
    plugins: [solid({ ssr: true })],
    define: { __BUILD_TIME_ISO__: JSON.stringify("2026-01-03T00:00:00.000Z") },
    build: { ssr: "src/ssr-entry.tsx", outDir: OUT, emptyOutDir: true, copyPublicDir: false, minify: false },
  });
  const file = readdirSync(OUT).find((name) => name.startsWith("ssr-entry."));
  ssr = await import(pathToFileURL(join(OUT, file)).href);
});

function allowanceFigure(values) {
  const name = "Fixture";
  const snapshots = values.map((value, i) => ({
    fetchedAt: new Date(Date.UTC(2026, 0, i + 1)).toISOString(),
    models: [{ name, usage: value === undefined ? {} : { go: value } }],
    plans: [{ id: "go", name: "Go", priceMonthly: 10, creditsMonthly: 60, sourceUrl: "" }],
  }));
  const series = Object.values(ssr.buildHistoryDataset({ snapshots }).models)[0];
  const html = ssr.renderApp("en", { page: { page: "model", slug: series.slug }, historyModel: series });
  const figure = html.match(/<figure[^>]*data-testid="history-chart-allowance"[^>]*>[\s\S]*?<\/figure>/)?.[0];
  assert.ok(figure, "allowance figure rendered");
  return figure;
}

test("finite latest allowance includes currency in caption, accessible label and native tooltip", () => {
  const html = allowanceFigure([null, 30, undefined]);
  assert.match(html, /<figcaption[\s\S]*?\$30[\s\S]*?<\/figcaption>/);
  assert.match(html, /aria-label="Monthly allowance: Go \$30"/);
  assert.match(html, /<title>Go · 2026-01-02: \$30<\/title>/);
});

test("unlimited latest allowance supersedes earlier finite observation", () => {
  const html = allowanceFigure([30, null, undefined]);
  assert.match(html, /<figcaption[\s\S]*?∞[\s\S]*?<\/figcaption>/);
  assert.match(html, /aria-label="Monthly allowance: Go ∞"/);
  assert.match(html, /<title>Go · 2026-01-01: \$30<\/title>/);
});

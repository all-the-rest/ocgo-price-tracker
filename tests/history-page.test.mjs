import { test, before } from "node:test";
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "vite";
import solid from "vite-plugin-solid";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "tests", ".ssr-history-page");
let renderOverview, renderModel;

before(async () => {
  await build({
    configFile: false,
    root: ROOT,
    logLevel: "error",
    plugins: [solid({ ssr: true, generate: "ssr" })],
    build: { ssr: "tests/history-page-ssr.tsx", outDir: OUT, emptyOutDir: true, copyPublicDir: false, minify: false },
  });
  const file = readdirSync(OUT).find((name) => name.startsWith("history-page-ssr."));
  ({ renderOverview, renderModel } = await import(pathToFileURL(join(OUT, file)).href));
});

const embedded = (html, id) => {
  const m = html.match(new RegExp(`<script[^>]*id="${id}"[^>]*>([\\s\\S]*?)</script>`));
  assert.ok(m, `${id}-Script fehlt`);
  return JSON.parse(m[1]);
};

// Solid setzt um dynamische Texte Hydration-Marker (`<!--$-->…<!--/-->`).
const plain = (html) => html.replace(/<!--[\s\S]*?-->/g, "");

const entry = (slug, name, extra = {}) => ({
  slug,
  name,
  tier: null,
  firstSeen: "2026-09-10T18:02:13.760Z",
  lastSeen: "2026-12-22T19:40:48.364Z",
  snapshotCount: 67,
  current: true,
  variantCount: 2,
  type: "chat",
  ...extra,
});

const series = (overrides = {}) => ({
  slug: "deepseek-v4-1-flash-off-peak",
  name: "DeepSeek V4.1 Flash",
  tier: "Off-Peak",
  variants: ["DeepSeek V4.1 Flash (Off-Peak)", "DeepSeek V4.1 Flash 1214 (Off-Peak)"],
  firstSeen: "2026-09-10T18:02:13.760Z",
  lastSeen: "2026-12-22T19:40:48.364Z",
  snapshotCount: 67,
  current: true,
  type: "chat",
  plans: [
    { id: "go", name: "Go", creditsMonthly: 60 },
    { id: "go-plus", name: "Go Plus", creditsMonthly: 240 },
    { id: "go-teams", name: "Go Teams", creditsMonthly: 65 },
  ],
  points: [
    { at: "2026-09-10T18:02:13.760Z", day: "2026-09-10", input: 0.15, output: 0.6, cachedRead: 0.003, cachedWrite: null, usage: { go: 60 }, credits: { go: 60 } },
    { at: "2026-09-11T18:02:13.760Z", day: "2026-09-11", input: 0.15, output: 0.6, cachedRead: 0.003, cachedWrite: 0.02, usage: { go: 60, "go-plus": null }, credits: { go: 60, "go-plus": 240 } },
    { at: "2026-09-12T18:02:13.760Z", day: "2026-09-12", input: 0.2, output: 0.8, cachedRead: 0.004, cachedWrite: 0.03, usage: { go: 80, "go-plus": 200, "go-teams": 65 }, credits: { go: 60, "go-plus": 240, "go-teams": 65 } },
  ],
  ...overrides,
});

test("detail page renders inline SVG charts and the embedded series", () => {
  const data = series();
  const html = renderModel(data);
  assert.match(html, /<h1[^>]*id="history-model-title"/);
  assert.match(html, /DeepSeek V4\.1 Flash/);
  assert.match(html, /Off-Peak/);
  assert.match(html, /Current/);
  assert.match(plain(html), /Grouped names:/);
  assert.match(html, /DeepSeek V4\.1 Flash 1214 \(Off-Peak\)/);

  // Ein eigenes Diagramm je vorhandener Preis-Metrik + Allowance.
  for (const id of ["input", "output", "cachedRead", "cachedWrite", "allowance"]) {
    assert.match(html, new RegExp(`data-testid="history-chart-${id}"`), id);
  }
  assert.match(html, /<svg/);
  assert.match(html, /<path d="M/);
  assert.doesNotMatch(html, /<script[^>]+src=/, "keine externen Chart-Libs");

  // Allowance: Plan-Tabs + 100 %-Referenz.
  assert.match(html, /data-testid="history-plan-tabs"/);
  assert.match(plain(html), /role="tab"[^>]*aria-selected="true"[^>]*>All plans/);
  assert.match(plain(html), /Go · Plan credit \(100%\)/);

  // Eingebettete Serie = exakt das JSON, aus dem der Client hydriert.
  assert.deepEqual(embedded(html, "history-series"), data);
});

test("cached write chart only appears when a value exists", () => {
  const without = series({
    points: series().points.map((p) => ({ ...p, cachedWrite: null })),
  });
  assert.doesNotMatch(renderModel(without), /data-testid="history-chart-cachedWrite"/);
  assert.match(renderModel(series()), /data-testid="history-chart-cachedWrite"/);
});

test("detail page is localized (de) and links back to the overview", () => {
  const html = renderModel(series(), "de");
  assert.match(html, /Alle Modelle/);
  assert.match(html, /href="\/de\/models\/"/);
  assert.match(html, /Gruppierte Schreibweisen/);
  assert.match(html, /Monatliche Allowance/);
  assert.match(html, /Aktuell/);
});

test("unknown slug falls back to the overview link instead of crashing", () => {
  const html = renderModel(null, "en", "does-not-exist");
  assert.match(html, /Model not found/);
  assert.match(html, /href="\/models\/"/);
  assert.doesNotMatch(html, /history-series/);
  const de = renderModel(null, "de", "gibt-es-nicht");
  assert.match(de, /Modell nicht gefunden/);
  assert.match(de, /href="\/de\/models\/"/);
});

test("all-unlimited allowance says Unlimited instead of No data", () => {
  const unlimited = series({
    points: series().points.map((p) => ({
      ...p,
      usage: { go: null, "go-plus": null },
      credits: { go: 60, "go-plus": 240 },
    })),
  });
  const html = renderModel(unlimited);
  assert.match(html, /Unlimited/);
  assert.doesNotMatch(html, /No data in the history/);
});

test("overview lists current and historical models with status, dates and counts", () => {
  const index = [
    entry("current-model", "Current Model"),
    entry("old-model", "Old Model", { current: false, snapshotCount: 3, variantCount: 1, lastSeen: "2026-10-01T10:00:00.000Z" }),
  ];
  const html = renderOverview(index);
  assert.match(html, /Model history/);
  assert.match(html, /Current Model/);
  assert.match(html, /Old Model/);
  assert.match(html, /Current/);
  assert.match(html, /Historical/);
  assert.match(plain(html), /All \(2\)/);
  assert.match(plain(html), /Current \(1\)/);
  assert.match(plain(html), /Historical \(1\)/);
  assert.match(html, /href="\/models\/current-model\/"/);
  assert.match(html, /data-testid="history-overview-table"/);

  // Der eingebettete Index ist die Hydration-Quelle für Filter.
  assert.deepEqual(embedded(html, "history-index"), index);
});

test("overview is localized and links into /de/models/", () => {
  const html = renderOverview([entry("current-model", "Current Model")], "de");
  assert.match(html, /Modell-Verlauf/);
  assert.match(html, /Aktuell/);
  assert.match(html, /href="\/de\/models\/current-model\/"/);
  assert.match(html, /Historisch/);
});

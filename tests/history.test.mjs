import { test, before } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "vite";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "tests", ".ssr-history");
let H;

// Reine TS-Logik ohne Solid/JSX: ein schlichter Vite-SSR-Build reicht.
before(async () => {
  await build({
    configFile: false,
    root: ROOT,
    logLevel: "error",
    build: { ssr: "src/history.ts", outDir: OUT, emptyOutDir: true, copyPublicDir: false, minify: false },
  });
  const file = readdirSync(OUT).find((name) => name.startsWith("history."));
  H = await import(pathToFileURL(join(OUT, file)).href);
});

const snapshot = (fetchedAt, models, extra = {}) => ({ fetchedAt, models, ...extra });
const row = (name, fields = {}) => ({
  name,
  tier: null,
  input: 1,
  output: 2,
  cachedRead: 0.1,
  cachedWrite: null,
  usage: null,
  ...fields,
});

// ---------------------------------------------------------------------------
// Normalisierung
// ---------------------------------------------------------------------------

test("normalization groups date/build stamps but keeps model versions apart", () => {
  assert.equal(H.normalizeHistoryName("DeepSeek V4.1 Flash 1214"), "DeepSeek V4.1 Flash");
  assert.equal(H.normalizeHistoryName("DeepSeek V4.1 Flash 1017"), "DeepSeek V4.1 Flash");
  assert.equal(H.normalizeHistoryName("DeepSeek V4.1 Flash 1214 Fast"), "DeepSeek V4.1 Flash Fast");

  // Versionen bleiben getrennt.
  assert.notEqual(H.historyIdentity("DeepSeek V4").key, H.historyIdentity("DeepSeek V4.1").key);
  assert.notEqual(H.historyIdentity("DeepSeek V4.1").key, H.historyIdentity("DeepSeek V4.1 Flash").key);

  // Kurze Zahlen sind Teil des Namens, keine Stempel.
  for (const name of ["GPT 5.6 Luna", "Kimi K2.6", "LongCat-2.0", "Jev 1.14", "Hy3", "Qwen3.8 Flash", "MiMo V2.5 Pro"]) {
    assert.equal(H.normalizeHistoryName(name), name, name);
  }
  // Nur eigenständige Tokens mit mind. 3 Stellen werden entfernt.
  assert.equal(H.normalizeHistoryName("Model 1214X"), "Model 1214X");
  assert.equal(H.normalizeHistoryName("V1214 Flash"), "V1214 Flash");
});

test("identity keeps peak/off-peak, fast, free, contributor, preview and tier apart", () => {
  const base = H.historyIdentity("DeepSeek V4.1 Flash").key;
  for (const [name, tier] of [
    ["DeepSeek V4.1 Flash", "Peak"],
    ["DeepSeek V4.1 Flash", "Off-Peak"],
    ["DeepSeek V4.1 Flash Fast", null],
    ["DeepSeek V4.1 Flash Free", null],
    ["DeepSeek V4.1 Flash Contributor", null],
    ["DeepSeek V4.1 Flash Preview", null],
    ["DeepSeek V4.1 Flash", "≤ 200K tokens"],
    ["DeepSeek V4.1 Flash", "> 200K tokens"],
  ]) {
    assert.notEqual(H.historyIdentity(name, tier).key, base, `${name} ${tier ?? ""}`);
  }
  // Tier-Grenzen bleiben getrennt (auch im Slug).
  assert.notEqual(
    H.historyIdentity("GPT 5.6 Luna", "≤ 272K tokens").slug,
    H.historyIdentity("GPT 5.6 Luna", "> 272K tokens").slug,
  );
});

test("50% off discount markers group with the base identity", () => {
  const base = H.historyIdentity("Gemini 4 Argon");
  const discounted = H.historyIdentity("Gemini 4 Argon", "50% off");
  assert.equal(discounted.key, base.key);
  assert.equal(discounted.slug, base.slug);
  assert.equal(H.normalizeHistoryTier("50% off"), null);
  // Andere Tier-Angaben bleiben erhalten.
  assert.equal(H.normalizeHistoryTier("≤ 100K tokens"), "≤ 100K tokens");
});

// ---------------------------------------------------------------------------
// Serien-Ableitung
// ---------------------------------------------------------------------------

test("variants are grouped into one series and versions stay separate", () => {
  const data = H.buildHistoryDataset({
    snapshots: [
      snapshot("2026-01-01T10:00:00.000Z", [row("Muse Ember 1.1 1017")]),
      snapshot("2026-01-02T10:00:00.000Z", [row("Muse Ember 1.1 1214"), row("Muse Ember 1.2")]),
    ],
  });
  const grouped = data.index.filter((e) => e.name === "Muse Ember 1.1");
  assert.equal(grouped.length, 1);
  assert.equal(grouped[0].variantCount, 2);
  assert.equal(data.index.filter((e) => e.name === "Muse Ember 1.2").length, 1);
  assert.equal(data.models[grouped[0].slug].variants.length, 2);
});

test("scalar usage maps to go, plan maps stay, missing keys are gaps and null is unlimited", () => {
  const data = H.buildHistoryDataset({
    snapshots: [
      snapshot("2026-01-01T10:00:00.000Z", [row("Example", { usage: 15 })], { monthlyCredit: 60 }),
      snapshot("2026-01-02T10:00:00.000Z", [row("Example", { usage: { go: 20, "go-plus": null } })], {
        plans: [
          { id: "go", name: "Go", priceMonthly: 10, creditsMonthly: 60, sourceUrl: "" },
          { id: "go-plus", name: "Go Plus", priceMonthly: 40, creditsMonthly: 240, sourceUrl: "" },
        ],
      }),
    ],
  });
  const series = Object.values(data.models).find((m) => m.name === "Example");
  assert.ok(series);
  const [first, second] = series.points;
  assert.deepEqual(first.usage, { go: 15 });
  assert.deepEqual(first.credits, { go: 60 });
  assert.equal(second.usage.go, 20);
  assert.equal(second.usage["go-plus"], null, "null = unlimited, Schlüssel bleibt");
  assert.equal(Object.prototype.hasOwnProperty.call(second.usage, "go-teams"), false, "fehlender Plan = Lücke");
  assert.deepEqual(second.credits, { go: 60, "go-plus": 240 });
});

test("scalar usage in a plan-aware snapshot is still assigned to go", () => {
  const data = H.buildHistoryDataset({
    snapshots: [
      snapshot("2026-01-01T10:00:00.000Z", [row("Example", { usage: 42 })], {
        plans: [
          { id: "go", name: "Go", priceMonthly: 10, creditsMonthly: 60, sourceUrl: "" },
          { id: "go-plus", name: "Go Plus", priceMonthly: 40, creditsMonthly: 240, sourceUrl: "" },
        ],
      }),
    ],
  });
  const series = Object.values(data.models)[0];
  assert.deepEqual(series.points[0].usage, { go: 42 });
  assert.equal(series.plans.length, 1);
  assert.equal(series.plans[0].id, "go");
});

test("daily dedupe keeps the last value per model and never drops a model seen earlier that day", () => {
  const data = H.buildHistoryDataset({
    snapshots: [
      snapshot("2026-01-01T06:00:00.000Z", [row("Early Bird", { input: 1 }), row("Daily", { input: 1 })]),
      snapshot("2026-01-01T18:00:00.000Z", [row("Daily", { input: 5 })]),
      snapshot("2026-01-02T10:00:00.000Z", [row("Daily", { input: 7 })]),
    ],
  });
  const daily = Object.values(data.models).find((m) => m.name === "Daily");
  const early = Object.values(data.models).find((m) => m.name === "Early Bird");
  assert.ok(daily && early, "auch Modelle aus einem früheren Snapshot desselben Tages bleiben");
  assert.equal(daily.points.length, 2);
  assert.equal(daily.points[0].input, 5, "letzter Snapshot des Tages gewinnt");
  assert.equal(daily.points[1].input, 7);
  assert.equal(daily.snapshotCount, 3, "Roh-Snapshots werden weiter gezählt");
  assert.equal(early.snapshotCount, 1);
});

test("a model absent between observations gets a gap point instead of a connected line", () => {
  const data = H.buildHistoryDataset({
    snapshots: [
      snapshot("2026-01-01T10:00:00.000Z", [row("Intermittent")]),
      snapshot("2026-01-02T10:00:00.000Z", [row("Other")]),
      snapshot("2026-01-03T10:00:00.000Z", [row("Intermittent")]),
    ],
  });
  const series = Object.values(data.models).find((m) => m.name === "Intermittent");
  assert.equal(series.points.length, 3);
  assert.equal(series.points[1].input, null);
});

test("missing fields become null and empty/absent snapshots are tolerated", () => {
  const data = H.buildHistoryDataset({
    snapshots: [
      { fetchedAt: "2026-01-01T10:00:00.000Z" },
      snapshot("2026-01-02T10:00:00.000Z", [{ name: "Bare", usage: undefined }]),
    ],
  });
  const series = Object.values(data.models).find((m) => m.name === "Bare");
  assert.ok(series);
  for (const field of ["input", "output", "cachedRead", "cachedWrite"]) assert.equal(series.points[0][field], null, field);
  assert.deepEqual(series.points[0].usage, {});

  const empty = H.buildHistoryDataset({});
  assert.deepEqual(empty.index, []);
  assert.equal(empty.snapshots, 0);
  assert.equal(empty.firstSeen, null);

  const noise = H.buildHistoryDataset({ snapshots: [null, { fetchedAt: 42 }, { fetchedAt: "2026-01-01T00:00:00.000Z" }] });
  assert.deepEqual(noise.index, []);
});

test("current flag comes from latest.json, latest-only models are kept", () => {
  const latest = {
    fetchedAt: "2026-01-03T10:00:00.000Z",
    sourceUrl: "",
    freeModelsSourceUrl: "",
    capabilitiesSourceUrl: "",
    sourceLang: "en",
    plans: [{ id: "go", name: "Go", priceMonthly: 10, creditsMonthly: 60, sourceUrl: "" }],
    peakRules: {},
    models: [row("Current", { usage: { go: 10 } }), row("Brand New", { usage: { go: 5 } })],
    freeModels: [],
  };
  const data = H.buildHistoryDataset(
    { snapshots: [snapshot("2026-01-01T10:00:00.000Z", [row("Old", { usage: { go: 1 } }), row("Current", { usage: { go: 9 } })])] },
    latest,
  );
  const byName = new Map(Object.values(data.models).map((m) => [m.name, m]));
  assert.equal(byName.get("Current").current, true);
  assert.equal(byName.get("Old").current, false);
  assert.equal(byName.get("Brand New").current, true, "latest-only-Modell bleibt in der Übersicht");
  assert.equal(byName.get("Brand New").points.length, 1);
  assert.equal(data.index[0].current, true, "aktuelle Modelle stehen oben");
});

test("slugs are unique for the real history (URL invariant)", () => {
  const history = JSON.parse(readFileSync(join(ROOT, "data", "history.json"), "utf8"));
  const latest = JSON.parse(readFileSync(join(ROOT, "data", "latest.json"), "utf8"));
  const data = H.buildHistoryDataset(history, latest);
  assert.ok(data.index.length > 0);
  const slugs = data.index.map((e) => e.slug);
  assert.equal(new Set(slugs).size, slugs.length);
  for (const entry of data.index) {
    const series = data.models[entry.slug];
    assert.ok(series, `Serie fehlt: ${entry.slug}`);
    assert.equal(series.slug, entry.slug);
    assert.ok(series.points.length > 0);
    assert.ok(series.firstSeen <= series.lastSeen);
  }
});

test("the client source never imports data/history.json", () => {
  const files = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (/\.(ts|tsx)$/.test(entry.name)) files.push(path);
    }
  };
  walk(join(ROOT, "src"));
  for (const file of files) {
    const source = readFileSync(file, "utf8");
    // Kommentare dürfen die Quelle nennen; ein echter Import wäre der Leak.
    assert.doesNotMatch(source, /(?:import|require)\s*\(?\s*["'][^"']*history\.json/, file);
  }
});


test("coexisting aliases remain visible without counting the snapshot twice", () => {
  const data = H.buildHistoryDataset({ snapshots: [snapshot("2026-01-01T10:00:00Z", [
    row("Muse Ember 1.1", { input: 1 }), row("Muse Ember 1.1 1214", { input: 5 }),
  ])] });
  const series = Object.values(data.models)[0];
  assert.deepEqual(series.variants, ["Muse Ember 1.1", "Muse Ember 1.1 1214"]);
  assert.equal(series.snapshotCount, 1);
  assert.equal(series.points[0].input, 1);
});

test("latest chart observation includes unlimited but skips gaps", () => {
  const finite = { value: 30, display: "$30" };
  const unlimited = { value: null, display: "∞" };
  const gap = { value: null };
  assert.equal(H.lastObservedPoint([finite, unlimited, gap]), unlimited);
  assert.equal(H.lastObservedPoint([unlimited, finite, gap]), finite);
  assert.equal(H.lastObservedPoint([gap]), null);
});

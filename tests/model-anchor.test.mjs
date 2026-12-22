// Modell-Permalinks: stabile Anker-IDs (`#model-<slug>`) für die Preiszeilen.
//
// Basis ist der Modell-Schlüssel (Name + Tier), NICHT die OpenCode-Modell-ID:
// die fehlt bei Decision-/Embedding-Modellen (models.dev listet sie nicht).
// Der Test läuft über denselben Vite-SSR-Build wie die Tabellen-Tests (eigene
// Ausgabe, damit parallele Testdateien sich nicht in die Quere kommen) und
// prüft zusätzlich eine Struktur-Invariante gegen data/latest.json — ohne
// feste Zahlen oder Modellnamen.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "vite";
import solid from "vite-plugin-solid";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT_DIR = join(ROOT, "tests", ".ssr-anchor");

let ssr;

before(async () => {
  await build({
    configFile: false,
    root: ROOT,
    logLevel: "error",
    plugins: [solid({ ssr: true, generate: "ssr" })],
    build: {
      ssr: "tests/ssr-entry.tsx",
      outDir: OUT_DIR,
      emptyOutDir: true,
      copyPublicDir: false,
      minify: false,
      sourcemap: false,
    },
  });
  const entry = join(
    OUT_DIR,
    readdirSync(OUT_DIR).find((f) => f.startsWith("ssr-entry."))
  );
  ssr = await import(pathToFileURL(entry).href);
});

test("modelAnchorId: Name + Tier → stabiler Slug", () => {
  const cases = [
    [{ name: "GPT-6 Luna Decision", tier: "≤ 272K tokens" }, "model-gpt-6-luna-decision-lte-272k-tokens"],
    [{ name: "GPT-6 Luna Decision", tier: "> 272K tokens" }, "model-gpt-6-luna-decision-gt-272k-tokens"],
    [{ name: "Jev 1.14", tier: null }, "model-jev-1-14"],
    [{ name: "DeepSeek V4.1 Flash 1214", tier: "Off-Peak" }, "model-deepseek-v4-1-flash-1214-off-peak"],
  ];
  for (const [input, expected] of cases) {
    assert.equal(ssr.modelAnchorId(input), expected, `${input.name} (${input.tier})`);
  }
});

test("modelAnchorId: ≤ und > ergeben verschiedene Anker", () => {
  const name = "GPT-6 Luna Decision";
  assert.notEqual(
    ssr.modelAnchorId({ name, tier: "≤ 272K tokens" }),
    ssr.modelAnchorId({ name, tier: "> 272K tokens" })
  );
});

test("modelAnchorId: fehlendes Tier = null (kein Anker-Unterschied)", () => {
  assert.equal(
    ssr.modelAnchorId({ name: "Jev 1.14" }),
    ssr.modelAnchorId({ name: "Jev 1.14", tier: null })
  );
});

test("data/latest.json: jede Modellzeile hat einen nicht-leeren, eindeutigen Anker", () => {
  const { models } = JSON.parse(readFileSync(join(ROOT, "data", "latest.json"), "utf8"));
  assert.ok(Array.isArray(models) && models.length > 0, "Modell-Katalog ist nicht leer");
  const anchors = models.map((m) => ssr.modelAnchorId(m));
  for (const [i, anchor] of anchors.entries()) {
    assert.match(anchor, /^model-.+/, `${models[i].name}: Anker-Präfix model- und nicht leer (${anchor})`);
  }
  const duplicates = anchors.filter((a, i) => anchors.indexOf(a) !== i);
  assert.equal(new Set(anchors).size, anchors.length, `doppelte Anker: ${[...new Set(duplicates)].join(", ")}`);
});

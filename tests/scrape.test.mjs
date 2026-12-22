import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as cheerio from "cheerio";
import {
  parseHtml,
  parsePlans,
  creditsMonthlyForPlan,
  parsePlanTable,
  parsePlanPrice,
  planIdFromLabel,
  extractPlanTableMap,
  parsePatternNum,
  computeDiff,
  buildChanges,
  upsertChangelogJson,
  mergeChanges,
  splitChange,
  mergeFreeModels,
  fetchZenFreeModelsForTest,
  validateSnapshot,
  validateChangelog,
  assertNonEmptyCatalog,
  modelKey,
  extractFreeModelsFromDocs,
  parseZenEndpointIds,
  parseZenFreeModelPrivacy,
  patternPartMatches,
  enrichCapabilities,
  computeCapabilityDiff,
  enrichFreeModels,
  parseDocsUsageBonuses,
  parsePeakRules,
  parsePeakRanges,
  parseWeekdayScope,
  parseWeekendScope,
  parseHolidays,
  parseEffectiveFrom,
  parsePrivacyNotes,
  validUntilFor,
  ScrapeError,
  usageMapsEqual,
  computePrivacyDiff,
  normalizeChangelogIds,
  parseGermanDate,
  parseEnglishDate,
  canonicalModelName,
  canonicalFreeName,
  buildModelsFromApi,
  fetchGoModels,
  finalizePlans,
} from "../scripts/scrape.mjs";
import * as scrapeModule from "../scripts/scrape.mjs";

const fixture = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "fixtures", "go-en.html"),
  "utf8"
);

const zenFixture = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "fixtures", "models-en.html"),
  "utf8"
);

// ---------------------------------------------------------------------------
// Synthetische Seiten im echten Doku-Aufbau: Plan-Tabelle +
// `div.docs-plan-tabs` mit einem `div[data-plan-panel]` je Plan (Panel-Key ==
// Plan-Id, Tabs als `button[data-plan-tab]`).
// ---------------------------------------------------------------------------

const EN_HEADERS = ["Model", "Input", "Output", "Cached Read", "Cached Write", "Monthly limit"];
// Deutsche Header bleiben als Kompatibilitäts-Nachweis (der Parser akzeptiert
// beide Sprachen, die Doku ist auf Englisch).
const DE_HEADERS = [
  "Modell",
  "Eingabe",
  "Ausgabe",
  "Cache-Lesevorgang",
  "Cache-Schreibvorgang",
  "Monatliches Limit",
];

function tableHtml(headers, rows) {
  return `<table><thead><tr>${headers.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${rows
    .map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`)
    .join("")}</tbody></table>`;
}

function planTable(plans) {
  return tableHtml(
    ["Plan", "Price", "Included usage"],
    plans.map((p) => [p.name, `$${p.price}/month`, "x"])
  );
}

/**
 * Baut eine Seite wie die Doku: Plan-Tabelle + Tab-Panels (Keys → Plan-Ids).
 * Panels ohne Preistabelle (Rate-Limits) werden bewusst nicht erzeugt.
 */
function buildPage({ plans = [{ name: "Go", price: 10 }], panels = [], extra = "" } = {}) {
  const panelsHtml = panels
    .map((p) => {
      const key = p.key ?? planIdFromLabel(p.label);
      const labelledBy = p.labelledBy ?? `go-pricing-tab-${key}`;
      return `<div role="tabpanel" id="go-pricing-panel-${key}" aria-labelledby="${labelledBy}" data-plan-panel="${key}">${p.table}</div>`;
    })
    .join("");
  const tabList = panels
    .map((p) => {
      const key = p.key ?? planIdFromLabel(p.label);
      return `<button type="button" role="tab" id="go-pricing-tab-${key}" aria-controls="go-pricing-panel-${key}" data-plan-tab="${key}">${p.label}</button>`;
    })
    .join("");
  const tabsHtml = panels.length
    ? `<div class="docs-plan-tabs" data-plan-tabs data-sync-key="go-plan"><div class="docs-plan-tabs-list" role="tablist">${tabList}</div>${panelsHtml}</div>`
    : "";
  return `<html><body><main>${planTable(plans)}${tabsHtml}${extra}</main></body></html>`;
}

const pricePanel = (label, rows, headers = EN_HEADERS) => ({ label, table: tableHtml(headers, rows) });
const privacyTable = (rows) => tableHtml(["Model", "Model training", "Data retention"], rows);

// ---------------------------------------------------------------------------
// parseHtml: echte Fixture (Plan-Tabelle + zwei Preistabellen)
// ---------------------------------------------------------------------------

test("parseHtml: extrahiert 42 Modelle aus dem HTML-Dump", () => {
  const models = parseHtml(fixture);
  assert.equal(models.length, 42);
  for (const m of models) {
    assert.equal(typeof m.name, "string");
    assert.equal(typeof m.usage, "object");
    assert.ok("go" in m.usage && "go-plus" in m.usage, `${m.name} hat usage.go/go-plus`);
  }
});

test("parseHtml: Grok 4.7 mit $15/$60-Nutzung", () => {
  const grok = parseHtml(fixture).find((m) => m.name === "Grok 4.7" && m.tier === "≤ 200K tokens");
  assert.equal(grok.input, 2);
  assert.equal(grok.output, 6);
  assert.equal(grok.cachedRead, 0.5);
  assert.equal(grok.cachedWrite, null);
  assert.deepEqual(grok.usage, { go: 15, "go-plus": 60 });
});

test("parseHtml: DeepSeek V4 Flash (Off-Peak) mit $30/$120-Nutzung", () => {
  const flash = parseHtml(fixture).find((m) => m.name === "DeepSeek V4 Flash" && m.tier === "Off-Peak");
  assert.equal(flash.input, 0.15);
  assert.equal(flash.output, 0.6);
  assert.deepEqual(flash.usage, { go: 30, "go-plus": 120 });
});

test("parseHtml: MiMo V2.5 Pro mit kleinen Preisen", () => {
  const pro = parseHtml(fixture).find((m) => m.name === "MiMo V2.5 Pro");
  assert.equal(pro.input, 0.435);
  assert.equal(pro.cachedRead, 0.003625);
  assert.deepEqual(pro.usage, { go: 15, "go-plus": 60 });
});

test("parseHtml: kostenlose Zeilen (Nutzung '-'/unbegrenzt) → Preise 0, usage null in beiden Plänen", () => {
  const free = parseHtml(fixture).filter((m) => m.usage.go === null);
  assert.deepEqual(free.map((m) => m.name).sort(), ["LongCat 2.5 Preview Free", "Step 5 Preview Free"]);
  for (const m of free) {
    assert.deepEqual(m.usage, { go: null, "go-plus": null });
    assert.deepEqual([m.input, m.output, m.cachedRead, m.cachedWrite], [0, 0, 0, 0]);
    assert.equal(m.pattern, null);
  }
});

test("parseHtml: Tier-Splitting bei GPT 5.6 Luna", () => {
  const models = parseHtml(fixture);
  const tiers = models
    .filter((m) => m.name === "GPT 5.6 Luna")
    .map((m) => m.tier)
    .sort();
  assert.deepEqual(tiers, ["> 272K tokens", "≤ 272K tokens"]);
  assert.equal(modelKey(models.find((m) => m.name === "GPT 5.6 Luna" && m.tier === "≤ 272K tokens")), "GPT 5.6 Luna (≤ 272K tokens)");
});

test("parseHtml: pro-Modell-Anfragemuster (Komma-Tausender)", () => {
  const models = parseHtml(fixture);
  const by = (name) => models.find((m) => m.name === name);
  assert.deepEqual(by("Grok 4.7").pattern, { input: 390, cachedRead: 32500, output: 120 });
  assert.deepEqual(by("GLM-5.3").pattern, { input: 700, cachedRead: 52000, output: 150 });
  assert.deepEqual(by("GLM-5.3-Flash").pattern, { input: 1000, cachedRead: 55000, output: 200 });
  assert.deepEqual(by("Kimi K2.6").pattern, { input: 870, cachedRead: 55000, output: 200 });
  assert.deepEqual(by("MiniMax M2.7").pattern, { input: 300, cachedRead: 55000, output: 125 });
  for (const l of models.filter((m) => m.name === "GPT 5.6 Luna")) {
    assert.deepEqual(l.pattern, { input: 1000, cachedRead: 50000, output: 220 });
  }
});

test("parseHtml: Zeile ohne Muster-Notiz bekommt das Default-Muster (Command-Code-Durchschnitt)", () => {
  // Regression 2026-10-14: Gemini 4 Argon Contributor kam mit Preisen, aber ohne
  // Muster-Notiz in die Doku — der Default (800/50.000/162) hält den Lauf am
  // Leben, statt alle Preis-Updates rot abzubrechen.
  const html = buildPage({
    panels: [pricePanel("Go", [["Gemini 4 Argon Contributor", "$4.00", "$20.00", "$0.20", "-", "$60"]])],
    extra: privacyTable([["Gemini 4 Argon Contributor", "Yes", "Not ZDR"]]),
  });
  assert.deepEqual(parseHtml(html)[0].pattern, { input: 800, cachedRead: 50000, output: 162 });
});

test("parseHtml: dokumentiertes Muster gewinnt gegen das Default-Muster", () => {
  const html = buildPage({
    panels: [pricePanel("Go", [["Gemini 4 Argon Contributor", "$4.00", "$20.00", "$0.20", "-", "$60"]])],
    extra:
      privacyTable([["Gemini 4 Argon Contributor", "Yes", "Not ZDR"]]) +
      "<ul><li>Gemini 4 Argon Contributor — 410 input, 71,300 cached, 310 output tokens per request</li></ul>",
  });
  assert.deepEqual(parseHtml(html)[0].pattern, { input: 410, cachedRead: 71300, output: 310 });
});

test("parseHtml: Familien-Fallback hat Vorrang vor dem Default-Muster", () => {
  // MiniMax M2.5 ohne eigene Notiz übernimmt das Muster von M2.7 — erst wenn es
  // davon nichts gibt, greift das Default-Muster.
  const html = buildPage({
    panels: [
      pricePanel("Go", [
        ["MiniMax M2.5", "$0.30", "$1.20", "$0.06", "-", "$60"],
        ["MiniMax M2.7", "$0.30", "$1.20", "$0.06", "-", "$60"],
      ]),
    ],
    extra:
      privacyTable([["MiniMax M2.5", "Not used", "0 days"]]) +
      "<ul><li>MiniMax M2.7 — 300 input, 55,000 cached, 125 output tokens per request</li></ul>",
  });
  const models = parseHtml(html);
  // M2.7 hat ein eigenes (dokumentiertes) Muster …
  assert.deepEqual(models.find((m) => m.name === "MiniMax M2.7").pattern, { input: 300, cachedRead: 55000, output: 125 });
  // … M2.5 übernimmt es über den Familien-Fallback statt des Defaults.
  assert.deepEqual(models.find((m) => m.name === "MiniMax M2.5").pattern, { input: 300, cachedRead: 55000, output: 125 });
});

// ---------------------------------------------------------------------------
// Pläne (Plan-Tabelle + Tab-Zuordnung)
// ---------------------------------------------------------------------------

test("parsePlans: Go (10/80) und Go Plus (40/240) aus der Fixture", () => {
  const plans = parsePlans(fixture);
  assert.deepEqual(plans, [
    {
      id: "go",
      name: "Go",
      priceMonthly: 10,
      creditsMonthly: 60,
      sourceUrl: "https://opencode.ai/v2/docs/console/go/",
    },
    {
      id: "go-plus",
      name: "Go Plus",
      priceMonthly: 40,
      creditsMonthly: 240,
      sourceUrl: "https://opencode.ai/v2/docs/console/go/",
    },
  ]);
});

test("only Go and Go Plus have the supported 6× credit basis", () => {
  const plans = parsePlans(fixture);
  assert.equal(plans.find((p) => p.id === "go").creditsMonthly, 60);
  assert.equal(plans.find((p) => p.id === "go-plus").creditsMonthly, 240);
  assert.equal(creditsMonthlyForPlan({ id: "new-unknown-plan", priceMonthly: 99 }, { id: "go", priceMonthly: 10 }), null);
});

test("Go Teams SOLL credit is Go monthly credits plus the per-model uplift", () => {
  const go = { id: "go", priceMonthly: 10 };
  const goCredits = creditsMonthlyForPlan(go);
  const teams = creditsMonthlyForPlan({ id: "go-teams", priceMonthly: 20 }, { ...go, creditsMonthly: goCredits });
  assert.equal(teams, goCredits + 5);
});

test("parsePlanPrice/planIdFromLabel: Formate und Normalisierung", () => {
  assert.equal(parsePlanPrice("$10/month"), 10);
  assert.equal(parsePlanPrice("$40/month"), 40);
  assert.equal(parsePlanPrice("10 $/month"), 10);
  assert.equal(parsePlanPrice("$10/Monat"), 10);
  assert.equal(planIdFromLabel("Go"), "go");
  assert.equal(planIdFromLabel("Go Plus"), "go-plus");
  assert.equal(planIdFromLabel("  Pro   Plus "), "pro-plus");
  assert.throws(() => parsePlanPrice("kostenlos"), ScrapeError);
});

test("parsePlanTable: englische Header (Plan/Price) funktionieren ebenfalls", () => {
  const html = `<html><body><main>${tableHtml(
    ["Plan", "Price", "Included usage"],
    [
      ["Go", "$10/month", "x"],
      ["Go Plus", "$40/month", "x"],
    ]
  )}</main></body></html>`;
  const plans = parsePlanTable(cheerio.load(html));
  assert.deepEqual(plans.map((p) => [p.id, p.priceMonthly]), [
    ["go", 10],
    ["go-plus", 40],
  ]);
});

test("extractPlanTableMap: ordnet über ARIA zu (nicht über Position)", () => {
  const $ = cheerio.load(
    buildPage({
      plans: [
        { name: "Go", price: 10 },
        { name: "Go Plus", price: 40 },
      ],
      panels: [
        pricePanel("Go", [["A", "$1", "$1", "-", "-", "$60"]]),
        pricePanel("Go Plus", [["A", "$1", "$1", "-", "-", "$120"]]),
      ],
    })
  );
  const plans = parsePlanTable($);
  const map = extractPlanTableMap($, plans);
  assert.deepEqual([...map.keys()], ["go", "go-plus"]);
});

test("parseHtml: deutsche Header werden erkannt (Kompatibilität)", () => {
  const dePricePanel = (label, rows) => ({ label, table: tableHtml(DE_HEADERS, rows) });
  const dePrivacyTable = (rows) => tableHtml(["Modell", "Modelltraining", "Datenaufbewahrung"], rows);
  const html = buildPage({
    panels: [dePricePanel("Go", [["Deutsches Modell", "$1.40", "$4.40", "$0.26", "-", "$15"]])],
    extra: dePrivacyTable([["Deutsches Modell", "Nicht verwendet", "0 Tage"]]),
  });
  const m = parseHtml(html)[0];
  assert.equal(m.name, "Deutsches Modell");
  assert.equal(m.input, 1.4);
  assert.deepEqual(m.usage, { go: 15 });
});

// ---------------------------------------------------------------------------
// Fehlerfälle der Plan-/Tab-Struktur
// ---------------------------------------------------------------------------

test("parseHtml: fehlende Plan-Tabelle → ScrapeError", () => {
  assert.throws(() => parseHtml("<html><body><h1>nix</h1></body></html>"), ScrapeError);
});

test("parseHtml: #Preistabellen ≠ #Pläne → ScrapeError", () => {
  const html = buildPage({
    plans: [
      { name: "Go", price: 10 },
      { name: "Go Plus", price: 40 },
    ],
    panels: [pricePanel("Go", [["A", "$1", "$1", "-", "-", "$60"]])],
  });
  assert.throws(() => parseHtml(html), /Anzahl Preistabellen/);
});

test("parseHtml: Panel-Label ohne passenden Plan → ScrapeError", () => {
  const html = buildPage({
    plans: [{ name: "Go", price: 10 }],
    panels: [pricePanel("Go Plus", [["A", "$1", "$1", "-", "-", "$60"]])],
  });
  assert.throws(() => parseHtml(html), /keinem Plan/);
});

test("parseHtml: Preis-Tab-Panel ohne data-plan-panel/aria-labelledby → ScrapeError", () => {
  const table = tableHtml(EN_HEADERS, [["A", "$1", "$1", "-", "-", "$60"]]);
  const html = `<html><body><main>${planTable([{ name: "Go", price: 10 }])}<div class="docs-plan-tabs" data-plan-tabs><div role="tablist"><button role="tab" id="go-pricing-tab-go" data-plan-tab="go">Go</button></div><div id="go-pricing-panel-go" role="tabpanel">${table}</div></div></main></body></html>`;
  assert.throws(() => parseHtml(html), /data-plan-panel\/aria-labelledby/);
});

test("parseHtml: Tab ohne zugehöriges Panel → ScrapeError", () => {
  const table = tableHtml(EN_HEADERS, [["A", "$1", "$1", "-", "-", "$60"]]);
  const html = `<html><body><main>${planTable([
    { name: "Go", price: 10 },
    { name: "Go Plus", price: 40 },
  ])}<div class="docs-plan-tabs" data-plan-tabs><div role="tablist"><button role="tab" id="go-pricing-tab-go" data-plan-tab="go">Go</button><button role="tab" id="go-pricing-tab-go-plus" data-plan-tab="go-plus">Go Plus</button></div><div id="go-pricing-panel-go" aria-labelledby="go-pricing-tab-go" data-plan-panel="go" role="tabpanel">${table}</div></div></main></body></html>`;
  assert.throws(() => parseHtml(html), /kein zugehöriges Panel/);
});

test("parseHtml: abweichende Tokenpreise zwischen den Plänen → ScrapeError", () => {
  const html = buildPage({
    plans: [
      { name: "Go", price: 10 },
      { name: "Go Plus", price: 40 },
    ],
    panels: [
      pricePanel("Go", [["A", "$1", "$1", "-", "-", "$60"]]),
      pricePanel("Go Plus", [["A", "$2", "$1", "-", "-", "$120"]]),
    ],
  });
  assert.throws(() => parseHtml(html), /Tokenpreise weichen/);
});

test("parseHtml: abweichende Modellmenge zwischen den Plänen → ScrapeError", () => {
  const html = buildPage({
    plans: [
      { name: "Go", price: 10 },
      { name: "Go Plus", price: 40 },
    ],
    panels: [
      pricePanel("Go", [["A", "$1", "$1", "-", "-", "$60"]]),
      pricePanel("Go Plus", [["B", "$1", "$1", "-", "-", "$120"]]),
    ],
  });
  assert.throws(() => parseHtml(html), /abweichende Modellzeilen/);
});

test("parseHtml: wirft bei unparsebarem Preis", () => {
  const html = buildPage({
    panels: [pricePanel("Go", [["Test Model", "$abc", "$1", "-", "-", "$60"]])],
  });
  assert.throws(() => parseHtml(html));
});

for (const limit of ["<strong>Unbegrenzt</strong>", "Unlimited", "-", "<strong>$60</strong>"]) {
  test(`parseHtml: Free-Preise mit Nutzung ${limit}`, () => {
    const html = buildPage({
      panels: [
        pricePanel("Go", [
          ["Union Alpha", "Free", " free ", "FREE", "-", `${limit}<br><small>für begrenzte Zeit</small>`],
          ["Priced Model", "$1", "$1", "-", "-", "$60"],
        ]),
      ],
      extra: privacyTable([["Other", "Not used", "0 days"]]),
    });
    const model = parseHtml(html).find((m) => m.name === "Union Alpha");
    const limited = limit.includes("$60");
    assert.deepEqual(model.usage, { go: limited ? 60 : null });
    assert.equal(model.pattern, null);
    for (const field of ["input", "output", "cachedRead"]) {
      assert.equal(model[field], 0, field);
    }
    assert.equal(model.cachedWrite, limited ? null : 0);
  });
}

test("parseHtml: unbekanntes Nutzungslimit bleibt ein Fehler", () => {
  const html = buildPage({
    panels: [pricePanel("Go", [["Broken", "$1", "$1", "-", "-", "<strong>Unknown</strong>"]])],
  });
  assert.throws(() => parseHtml(html), /Nutzung unparsebar/);
});

// ---------------------------------------------------------------------------
// Anfragemuster-Zahlen
// ---------------------------------------------------------------------------

test("parsePatternNum: Komma-Tausender (32,500) UND Punkt-Tausender (1.100)", () => {
  assert.equal(parsePatternNum("32,500"), 32500);
  assert.equal(parsePatternNum("1.100"), 1100);
  assert.equal(parsePatternNum("71,300"), 71300);
  assert.equal(parsePatternNum("76,500"), 76500);
  assert.equal(parsePatternNum("1.5"), 1.5);
  assert.throws(() => parsePatternNum("abc"), ScrapeError);
  assert.throws(() => parsePatternNum(""), ScrapeError);
});

test("patternPartMatches: härtet gegen Kollisionen", () => {
  assert.equal(patternPartMatches("5.1", "glm5.1", "glm"), true);
  assert.equal(patternPartMatches("5.1", "glm5.10", "glm"), false);
  assert.equal(patternPartMatches("k2.6", "kimik2.6", "kimik"), true);
  assert.equal(patternPartMatches("kimik2.7", "kimik2.7code", "kimik"), true);
});

test("parseDocsUsageBonuses: extrahiert den 4×-Faktor aus der Doku-Zelle", () => {
  const $ = cheerio.load(`<html><body><main>${tableHtml(EN_HEADERS, [
    ["DeepSeek V4.1 Flash", "$0.15", "$0.60", "$0.003", "-", "<del>$15</del> <strong>$60</strong><br><small>4x · Endet am 20. Sept.</small>"],
    ["Grok 4.7", "$1", "$2", "$0.1", "-", "$15"],
  ])}</main></body></html>`);
  const bonuses = parseDocsUsageBonuses($);
  assert.equal(bonuses.get("deepseekv4.1flash"), 4);
  assert.equal(bonuses.size, 1);
});

test("parseHtml: Nutzungs-Zelle mit Doku-Bonus (del/strong/small) → aktueller Wert", () => {
  const html = buildPage({
    panels: [
      pricePanel("Go", [
        [
          "DeepSeek V4.1 Flash (Off-Peak)",
          "$0.15",
          "$0.60",
          "$0.003",
          "-",
          "<del>$15</del> <strong>$60</strong><br><small>4x · Endet am 20. Sept.</small>",
        ],
      ]),
    ],
    extra:
      privacyTable([["DeepSeek V4.1 Flash", "Not used", "0 days"]]) +
      "<ul><li>DeepSeek V4.1 Flash — 410 input, 71,300 cached, 310 output tokens per request</li></ul>",
  });
  const model = parseHtml(html)[0];
  assert.deepEqual(model.usage, { go: 60 });
  assert.deepEqual(model.pattern, { input: 410, cachedRead: 71300, output: 310 });
});

// ---------------------------------------------------------------------------
// Peak-Regeln (datengetrieben: Wochentags-Scope, Wochenende, Feiertage)
// ---------------------------------------------------------------------------
// Legacy-HTML-Fixture-Parser-Abdeckung: Die historischen Testlabels und
// `Asia/Shanghai`-Erwartungen beschreiben nicht den Live-API-Pfad; dort mappt
// `utc_days` auf UTC.

test("parseWeekdayScope: deutsch (montags bis freitags / werktags / Bereich)", () => {
  assert.deepEqual(parseWeekdayScope("Die Peak-Zeiten sind montags bis freitags von 01:00-04:00 UTC"), [1, 2, 3, 4, 5]);
  assert.deepEqual(parseWeekdayScope("werktags 01:00-04:00 UTC"), [1, 2, 3, 4, 5]);
  assert.deepEqual(parseWeekdayScope("montags bis samstags"), [1, 2, 3, 4, 5, 6]);
});

test("parseWeekdayScope: englisch (Monday through Friday / Mon-Fri / weekdays)", () => {
  assert.deepEqual(parseWeekdayScope("Peak hours are 01:00-04:00 UTC, Monday through Friday"), [1, 2, 3, 4, 5]);
  assert.deepEqual(parseWeekdayScope("Mon-Fri, 01:00-04:00 UTC"), [1, 2, 3, 4, 5]);
  assert.deepEqual(parseWeekdayScope("weekdays 06:00-10:00 UTC"), [1, 2, 3, 4, 5]);
});

test("parseWeekdayScope: kein Scope → null (Aufrufer bricht rot ab)", () => {
  assert.equal(parseWeekdayScope("Peak hours are 01:00-04:00 UTC; all other hours are Off-Peak."), null);
});

test("parseWeekendScope: deutsch und englisch → Sa/So", () => {
  assert.deepEqual(parseWeekendScope("alle anderen Zeiten, einschließlich der Wochenenden, sind Off-Peak"), [6, 7]);
  assert.deepEqual(parseWeekendScope("Saturday and Sunday are off-peak"), [6, 7]);
  assert.deepEqual(parseWeekendScope("sa/so durchgehend Off-Peak"), [6, 7]);
  assert.equal(parseWeekendScope("keine Wochenend-Regel"), null);
});

test("parseHolidays: chinesische Feiertage (de/en) → Kalender china", () => {
  assert.deepEqual(parseHolidays("gilt außer an chinesischen Feiertagen"), { policy: "off-peak", calendar: "china" });
  assert.deepEqual(parseHolidays("excluding Chinese public holidays"), { policy: "off-peak", calendar: "china" });
  assert.equal(parseHolidays("Peak montags bis freitags 01:00-04:00 UTC"), null);
});

test("parseHolidays: Feiertags-Aussage ohne Land → ScrapeError", () => {
  assert.throws(() => parseHolidays("excluding public holidays"), ScrapeError);
  assert.throws(() => parseHolidays("außer an Feiertagen"), ScrapeError);
});

test("parseEffectiveFrom: englische DeepSeek-Formulierung → ISO mit Offset", () => {
  assert.equal(
    parseEffectiveFrom("Effective 00:00 (Beijing Time) on Sunday, August 23, 2026", "Asia/Shanghai"),
    "2026-08-23T00:00:00+08:00"
  );
  assert.equal(parseEffectiveFrom("Peak montags bis freitags 01:00-04:00 UTC", "Asia/Shanghai"), undefined);
});

test("parsePeakRules: englischer Flash/Pro/Vision-Hinweis der Live-Doku → gemeinsame Regel (Mo–Fr, Wochenende, Peking-Zeit)", () => {
  const $ = cheerio.load(
    "<main><p><strong>DeepSeek V4.1 Flash / V4 Pro / V4 Flash / V4 Flash Vision Exp:</strong> Peak hours are 01:00-04:00 and 06:00-10:00 UTC, Monday through Friday; all other hours, including weekends, are Off-Peak.</p></main>"
  );
  const models = [
    { name: "DeepSeek V4.1 Flash", tier: "Off-Peak" },
    { name: "DeepSeek V4.1 Flash", tier: "Peak" },
    { name: "DeepSeek V4 Flash", tier: "Off-Peak" },
    { name: "DeepSeek V4 Flash", tier: "Peak" },
    { name: "DeepSeek V4 Pro", tier: "Off-Peak" },
    { name: "DeepSeek V4 Pro", tier: "Peak" },
    { name: "DeepSeek V4 Flash Vision Exp", tier: "Off-Peak" },
    { name: "DeepSeek V4 Flash Vision Exp", tier: "Peak" },
  ];
  const expected = {
    timezone: "Asia/Shanghai",
    peak: { days: [1, 2, 3, 4, 5], windowsUtc: [[1, 4], [6, 10]] },
    offPeak: { days: [6, 7], allDay: true },
    // Kein `holidays`: die OpenCode-Doku nennt an der Peak-Notiz keine Feiertage
    // (strikt quellenbindend, kein Override).
  };
  assert.deepEqual(parsePeakRules($, models), {
    "deepseekv4.1flash": expected,
    deepseekv4flash: expected,
    deepseekv4pro: expected,
    deepseekv4flashvisionexp: expected,
  });
});

test("parsePeakRules: verkürzter Live-Eintrag (V4 Pro ohne Präfix) trifft das Modell", () => {
  const $ = cheerio.load(
    "<main><p><strong>DeepSeek V4.1 Flash / V4 Pro:</strong> Peak hours are 01:00-04:00 and 06:00-10:00 UTC, Monday through Friday; all other hours, including weekends, are Off-Peak.</p></main>"
  );
  const expected = {
    timezone: "Asia/Shanghai",
    peak: { days: [1, 2, 3, 4, 5], windowsUtc: [[1, 4], [6, 10]] },
    offPeak: { days: [6, 7], allDay: true },
  };
  // Regression 2026-10-14: die Doku hat „V4 Flash"/„V4 Flash Vision Exp" aus dem
  // Eintrag gestrichen — „V4 Pro" blieb als Kurzform ohne Familien-Präfix stehen.
  assert.deepEqual(
    parsePeakRules($, [
      { name: "DeepSeek V4.1 Flash", tier: "Off-Peak" },
      { name: "DeepSeek V4.1 Flash", tier: "Peak" },
      { name: "DeepSeek V4 Pro", tier: "Off-Peak" },
      { name: "DeepSeek V4 Pro", tier: "Peak" },
    ]),
    { "deepseekv4.1flash": expected, deepseekv4pro: expected }
  );
});

test("parsePeakRules: ein aus dem Listen-Eintrag entferntes Modell ist kein Parse-Fehler", () => {
  const $ = cheerio.load(
    "<main><p><strong>DeepSeek V4.1 Flash / V4 Pro:</strong> Peak hours are 01:00-04:00 and 06:00-10:00 UTC, Monday through Friday; all other hours, including weekends, are Off-Peak.</p></main>"
  );
  // Nur „V4 Pro" steht noch in der Preistabelle — der Eintrag bleibt zuordenbar.
  const rules = parsePeakRules($, [
    { name: "DeepSeek V4 Pro", tier: "Off-Peak" },
    { name: "DeepSeek V4 Pro", tier: "Peak" },
  ]);
  assert.deepEqual(Object.keys(rules), ["deepseekv4pro"]);
  assert.deepEqual(rules.deepseekv4pro.peak.windowsUtc, [[1, 4], [6, 10]]);
  assert.deepEqual(rules.deepseekv4pro.offPeak.days, [6, 7]);
});

test("parsePeakRules: Kurzform matcht nicht fremde Familie (Präfix muss belegt sein)", () => {
  const $ = cheerio.load(
    "<main><p><strong>DeepSeek V4.1 Flash / V4 Pro:</strong> Peak hours are 01:00-04:00 UTC, Monday through Friday.</p></main>"
  );
  // „Kimi V4 Pro" endet zwar auf „v4pro", die Notiz belegt aber kein „kimi"-Präfix.
  assert.throws(() => parsePeakRules($, [{ name: "Kimi V4 Pro", tier: "Peak" }]), (err) => {
    assert.ok(err instanceof ScrapeError);
    assert.match(err.message, /keinem Modell zugeordnet/);
    return true;
  });
});

test("parsePeakRules: englischer Hinweis mit Feiertagen → holidays china", () => {
  const $ = cheerio.load(
    "<main><p><strong>DeepSeek V4 Flash:</strong> Peak hours are 01:00-04:00 and 06:00-10:00 UTC, Monday through Friday, excluding Chinese public holidays. All other hours are off-peak, including weekends.</p></main>"
  );
  const rules = parsePeakRules($, [{ name: "DeepSeek V4 Flash", tier: "Peak" }]);
  assert.deepEqual(rules.deepseekv4flash.holidays, { policy: "off-peak", calendar: "china" });
  assert.deepEqual(rules.deepseekv4flash.peak.days, [1, 2, 3, 4, 5]);
  assert.deepEqual(rules.deepseekv4flash.offPeak.days, [6, 7]);
});

test("parsePeakRules: zwei Notizen erhalten je ihre eigene Regel", () => {
  const $ = cheerio.load(
    "<main>" +
      "<p><strong>DeepSeek Coder:</strong> Peak hours are 01:00-04:00 UTC, Monday through Friday.</p>" +
      "<p><strong>DeepSeek R1:</strong> Peak hours are 08:00-12:00 UTC, Monday through Friday.</p>" +
      "</main>"
  );
  const models = [
    { name: "DeepSeek Coder", tier: "Peak" },
    { name: "DeepSeek R1", tier: "Peak" },
  ];
  const rules = parsePeakRules($, models);
  assert.deepEqual(rules.deepseekcoder.peak.windowsUtc, [[1, 4]]);
  assert.deepEqual(rules.deepseekr1.peak.windowsUtc, [[8, 12]]);
});

test("parsePeakRules: Notiz ohne Wochentags-Scope → ScrapeError", () => {
  const $ = cheerio.load(
    "<main><p><strong>DeepSeek V4 Flash:</strong> Peak hours are 01:00-04:00 UTC; all other hours are Off-Peak.</p></main>"
  );
  assert.throws(() => parsePeakRules($, [{ name: "DeepSeek V4 Flash", tier: "Peak" }]), (err) => {
    assert.ok(err instanceof ScrapeError);
    assert.match(err.message, /Wochentags-Scope/);
    return true;
  });
});

test("parsePeakRules: Peak-Modell ohne Notiz → ScrapeError nennt das Modell", () => {
  const $ = cheerio.load(
    "<main><p><strong>DeepSeek V4 Flash:</strong> Peak hours are 01:00-04:00 UTC, Monday through Friday.</p></main>"
  );
  const models = [
    { name: "DeepSeek V4 Flash", tier: "Peak" },
    { name: "Grok 4.7", tier: "Peak" },
  ];
  assert.throws(() => parsePeakRules($, models), (err) => {
    assert.ok(err instanceof ScrapeError);
    assert.match(err.message, /Grok 4\.7/);
    return true;
  });
});

test("parsePeakRules: Peak-/UTC-Notiz ohne Peak-Modell → ScrapeError", () => {
  const $ = cheerio.load(
    "<main>" +
      "<p><strong>DeepSeek Coder:</strong> Peak hours are 01:00-04:00 UTC, Monday through Friday.</p>" +
      "<p><strong>Alle Peak-Preise:</strong> gelten täglich von 00:00-23:00 UTC für Neukunden.</p>" +
      "</main>"
  );
  assert.throws(() => parsePeakRules($, [{ name: "DeepSeek Coder", tier: "Peak" }]), ScrapeError);
});

test("parsePeakRules: Wochenend-Angabe widerspricht dem Peak-Scope → ScrapeError", () => {
  const $ = cheerio.load(
    "<main><p><strong>DeepSeek Coder:</strong> Peak 01:00-04:00 UTC montags bis samstags; Samstag und Sonntag sind Off-Peak.</p></main>"
  );
  assert.throws(
    () => parsePeakRules($, [{ name: "DeepSeek Coder", tier: "Peak" }]),
    (err) => {
      assert.ok(err instanceof ScrapeError);
      assert.match(err.message, /Wochenend-Angabe/);
      return true;
    }
  );
});

test("parsePeakRules: zwei Notizen mit widersprüchlichen Regeln → ScrapeError", () => {
  const $ = cheerio.load(
    "<main>" +
      "<p><strong>DeepSeek Coder:</strong> Peak hours are 01:00-04:00 UTC, Monday through Friday.</p>" +
      "<p><strong>DeepSeek Coder:</strong> Peak hours are 06:00-10:00 UTC, Monday through Friday.</p>" +
      "</main>"
  );
  assert.throws(() => parsePeakRules($, [{ name: "DeepSeek Coder", tier: "Peak" }]), (err) => {
    assert.ok(err instanceof ScrapeError);
    assert.match(err.message, /Widersprüchliche Peak-Regeln/);
    assert.match(err.message, /DeepSeek Coder/);
    return true;
  });
});

test("parsePeakRules: die Quelle nennt keine Feiertage → kein holidays-Feld", () => {
  const $ = cheerio.load(
    "<main><p><strong>DeepSeek V4 Flash / Pro:</strong> Die Peak-Zeiten sind montags bis freitags von 01:00-04:00 und 06:00-10:00 UTC; alle anderen Zeiten, einschließlich der Wochenenden, sind Off-Peak.</p></main>"
  );
  const rules = parsePeakRules($, [
    { name: "DeepSeek V4 Flash", tier: "Peak" },
    { name: "DeepSeek V4 Pro", tier: "Peak" },
  ]);
  for (const rule of Object.values(rules)) {
    assert.equal("holidays" in rule, false, "kein Feiertags-Override (strikt quellenbindend)");
  }
});

test("parsePeakRanges: ungültiges Fenster → ScrapeError", () => {
  assert.throws(() => parsePeakRanges("Peak hours are 99:00-04:00 UTC"), ScrapeError);
  assert.throws(() => parsePeakRanges("Peak hours are 04:00-01:00 UTC"), ScrapeError);
  assert.throws(() => parsePeakRanges("Peak hours ohne Zahl UTC"), ScrapeError);
});

// ---------------------------------------------------------------------------
// Datenschutz
// ---------------------------------------------------------------------------

test("parseHtml: Datenschutz — Grok 4.7 mit 30 Tagen Aufbewahrung", () => {
  const grok = parseHtml(fixture).find((m) => m.name === "Grok 4.7");
  assert.deepEqual(grok.privacy, { training: false, retentionDays: 30, validUntil: null });
});

test("parseHtml: Datenschutz — ZDR-Modelle mit true (0 Tage)", () => {
  const glm = parseHtml(fixture).find((m) => m.name === "GLM-5.2");
  assert.deepEqual(glm.privacy, { training: false, retentionDays: true, validUntil: null });
});

test("parseHtml: Datenschutz — DeepSeek V4 Flash mit gültig-bis-Datum (valid through October 31, 2026)", () => {
  const flash = parseHtml(fixture).find((m) => m.name === "DeepSeek V4 Flash");
  assert.deepEqual(flash.privacy, { training: false, retentionDays: true, validUntil: "2026-10-31" });
});

test("parseHtml: kostenlose Preistabellen-Zeile ohne Nutzung bekommt Datenschutz", () => {
  const free = parseHtml(fixture).find((m) => m.name === "LongCat 2.5 Preview Free");
  assert.deepEqual(free.privacy, { training: false, retentionDays: true, validUntil: null });
});

test("parsePrivacyNotes: Familien-Label (DeepSeek) → validUntil (ISO)", () => {
  const $ = cheerio.load(
    "<main><ul><li><strong>DeepSeek:</strong> ZDR agreement is renewed monthly. The current agreement is valid through October 31, 2026.</li></ul></main>"
  );
  const notes = parsePrivacyNotes($);
  assert.equal(notes.get("deepseek"), "2026-10-31");
});

test("parsePrivacyNotes: deutsches „gilt bis einschließlich“ bleibt gültig (Kompatibilität)", () => {
  const $ = cheerio.load(
    "<main><ul><li><strong>DeepSeek:</strong> Die ZDR-Vereinbarung wird monatlich erneuert. Die aktuelle Vereinbarung gilt bis einschließlich 30. September 2026.</li></ul></main>"
  );
  const notes = parsePrivacyNotes($);
  assert.equal(notes.get("deepseek"), "2026-09-30");
});

test("validUntilFor: Familien-Fallback gilt für alle Modelle der Familie", () => {
  const map = new Map([["deepseek", "2026-09-30"]]);
  assert.equal(validUntilFor("deepseekv4flash", map), "2026-09-30");
  assert.equal(validUntilFor("deepseekv4pro", map), "2026-09-30");
  assert.equal(validUntilFor("deepseekv41flash", map), "2026-09-30");
});

test("validUntilFor: Exakt-/spezifischer Treffer gewinnt gegen Familien-Fallback", () => {
  const map = new Map([
    ["deepseek", "2026-09-30"],
    ["deepseekv4flash", "2026-10-31"],
  ]);
  assert.equal(validUntilFor("deepseekv4flash", map), "2026-10-31");
  assert.equal(validUntilFor("deepseekv4pro", map), "2026-09-30");
});

test("validUntilFor: ohne Treffer null, kein falscher Präfix-Match", () => {
  assert.equal(validUntilFor("grok47", new Map([["deepseek", "2026-09-30"]])), null);
  assert.equal(validUntilFor("deepseekv4flash", new Map()), null);
});

test("parseHtml: Datenschutz-Notiz ohne passendes Modell → ScrapeError", () => {
  const html = buildPage({
    panels: [pricePanel("Go", [["Alpha", "$1", "$1", "-", "-", "$60"]])],
    extra:
      privacyTable([["Alpha", "Not used", "0 days"]]) +
      "<ul><li><strong>DeepSeek:</strong> Die ZDR-Vereinbarung gilt bis einschließlich 30. September 2026.</li></ul>",
  });
  assert.throws(() => parseHtml(html), ScrapeError);
});

test("parseHtml: Datenschutz — Muse Spark 1.2 ohne ZDR ('Not ZDR' → false)", () => {
  const muse = parseHtml(fixture).find((m) => m.name === "Muse Spark 1.2 Contributor");
  assert.deepEqual(muse.privacy, { training: true, retentionDays: false, validUntil: null });
});

test("parseHtml: Datenschutz — unbekannte Aufbewahrung ('–') lässt retentionDays weg", () => {
  const html = buildPage({
    panels: [pricePanel("Go", [["Alpha", "$1", "$1", "-", "-", "$60"]])],
    extra: privacyTable([["Alpha", "Not used", "–"]]),
  });
  const privacy = parseHtml(html)[0].privacy;
  assert.equal(privacy.training, false);
  assert.equal(privacy.retentionDays, undefined);
});

test("parseHtml: Datenschutz — Fußnoten-Stern ('0 days*') zählt als ZDR", () => {
  const html = buildPage({
    panels: [pricePanel("Go", [["Alpha", "$1", "$1", "-", "-", "$60"]])],
    extra: privacyTable([["Alpha", "Not used", "0 days*"]]),
  });
  assert.deepEqual(parseHtml(html)[0].privacy, { training: false, retentionDays: true, validUntil: null });
});

test("parseHtml: Datenschutz — Luna (beide Tiers) aus einer Tabellenzeile", () => {
  const luna = parseHtml(fixture).filter((m) => m.name === "GPT 5.6 Luna");
  assert.equal(luna.length, 2);
  for (const l of luna) {
    assert.deepEqual(l.privacy, { training: false, retentionDays: 30, validUntil: null });
  }
});

test("parseHtml: Datenschutz — MiniMax M2.5 übernimmt Familien-Fallback von M2.7", () => {
  const html = buildPage({
    panels: [
      pricePanel("Go", [
        ["MiniMax M2.5", "$0.30", "$1.20", "$0.06", "-", "$60"],
        ["MiniMax M2.7", "$0.30", "$1.20", "$0.06", "-", "$60"],
      ]),
    ],
    extra: privacyTable([["MiniMax M2.7", "Not used", "0 days"]]),
  });
  const mimo = parseHtml(html).find((m) => m.name === "MiniMax M2.5");
  assert.deepEqual(mimo.privacy, {
    training: false,
    retentionDays: true,
    validUntil: null,
    fallback: true,
  });
});

test("parseHtml: Datenschutz — Modell ohne Zeile und ohne Fallback bleibt null", () => {
  const html = buildPage({
    panels: [pricePanel("Go", [["Alpha", "$1", "$1", "-", "-", "$60"]])],
    extra: privacyTable([["Beta", "Not used", "0 days"]]),
  });
  assert.equal(parseHtml(html)[0].privacy, null);
});

test("parseHtml: wirft bei fehlender Datenschutz-Tabelle", () => {
  const html = buildPage({
    panels: [pricePanel("Go", [["Test Model", "$1", "$1", "-", "-", "$60"]])],
  });
  assert.throws(() => parseHtml(html));
});

// ---------------------------------------------------------------------------
// Namens-Normalisierung
// ---------------------------------------------------------------------------

test("canonicalModelName: normalisiert MiMo-Bindestrich-Schreibweisen", () => {
  assert.equal(canonicalModelName("MiMo-V2.5"), "MiMo V2.5");
  assert.equal(canonicalModelName("MiMo-V2.5-Pro"), "MiMo V2.5 Pro");
  assert.equal(canonicalModelName("MiMo-V2.6-Flash"), "MiMo V2.6 Flash");
  assert.equal(canonicalModelName("MiMo-V2.6-Pro"), "MiMo V2.6 Pro");
  assert.equal(canonicalModelName("MiMo V2.5"), "MiMo V2.5");
  assert.equal(canonicalModelName("GLM-5.2"), "GLM-5.2");
  assert.equal(canonicalModelName("Grok 4.7"), "Grok 4.7");
});

test("canonicalFreeName: normalisiert Free-Anzeigenamen, behält Suffix", () => {
  assert.equal(canonicalFreeName("MiMo-V2.6-Flash Free"), "MiMo V2.6 Flash Free");
  assert.equal(canonicalFreeName("Ox Alpha Free"), "Ox Alpha Free");
});

test("parseHtml: Bindestrich-Schreibweise wird auf kanonische Namen normalisiert", () => {
  const spaced = fixture.replaceAll("<td>MiMo-V2.5</td>", "<td>MiMo V2.5</td>");
  assert.ok(spaced !== fixture);
  const models = parseHtml(spaced);
  const mimo = models.find((m) => m.name === "MiMo V2.5");
  assert.ok(mimo);
  // Muster und Datenschutz bleiben zugeordnet.
  assert.deepEqual(mimo.pattern, { input: 830, cachedRead: 71500, output: 295 });
  assert.ok(mimo.privacy);
});

// ---------------------------------------------------------------------------
// Diff / Changelog (usage als Map, usage_changed mit plan)
// ---------------------------------------------------------------------------

const base = [
  { name: "Alpha", tier: null, usage: { go: 60 }, input: 1, output: 2, cachedRead: 0.1, cachedWrite: null },
  { name: "Beta", tier: null, usage: { go: 15 }, input: 1, output: 2, cachedRead: 0.1, cachedWrite: null },
];

test("usageMapsEqual: gleiche Schlüssel/Werte gleich, fehlende oder abweichende ungleich", () => {
  assert.equal(usageMapsEqual({ go: 15, "go-plus": 60 }, { go: 15, "go-plus": 60 }), true);
  assert.equal(usageMapsEqual({ go: 15 }, { go: 15, "go-plus": 60 }), false);
  assert.equal(usageMapsEqual({ go: 15 }, { go: 30 }), false);
  assert.equal(usageMapsEqual({ go: null }, { "go-plus": null }), false);
});

test("computeDiff: erkennt hinzugefügte und entfernte Modelle", () => {
  const next = [
    ...base,
    { name: "Gamma", tier: null, usage: { go: 60 }, input: 1, output: 2, cachedRead: 0.1, cachedWrite: null },
  ];
  const diff = computeDiff(base, next);
  assert.deepEqual(diff.added, ["Gamma"]);
  assert.deepEqual(diff.removed, []);
  const removed = computeDiff(next, base);
  assert.deepEqual(removed.removed, ["Gamma"]);
});

test("computeDiff: erkennt Nutzungsverbesserung als komplette Pricing-Änderung", () => {
  const next = [{ ...base[0] }, { ...base[1], usage: { go: 60 } }];
  const diff = computeDiff(base, next);
  assert.deepEqual(diff.changed, [
    {
      key: "Beta",
      from: { input: 1, output: 2, cachedRead: 0.1, cachedWrite: null, usage: { go: 15 } },
      to: { input: 1, output: 2, cachedRead: 0.1, cachedWrite: null, usage: { go: 60 } },
    },
  ]);
});

test("computeDiff: erkennt Preisänderung mit Float-Toleranz", () => {
  const next = [{ ...base[0], input: 1.0000000001 }, { ...base[1] }];
  assert.equal(computeDiff(base, next).changed.length, 0);
  const changed = [{ ...base[0], input: 1.5 }, { ...base[1] }];
  const diff = computeDiff(base, changed);
  assert.equal(diff.changed.length, 1);
  assert.equal(diff.changed[0].key, "Alpha");
  assert.equal(diff.changed[0].from.input, 1);
  assert.equal(diff.changed[0].to.input, 1.5);
});

test("computeDiff: neue Plan-Nutzung (go-plus) ist eine Änderung", () => {
  const next = [{ ...base[0], usage: { go: 60, "go-plus": 120 } }, { ...base[1] }];
  const diff = computeDiff(base, next);
  assert.equal(diff.changed.length, 1);
  assert.deepEqual(diff.changed[0].to.usage, { go: 60, "go-plus": 120 });
});

test("buildChanges: Legacy-Snapshot mit Skalar-usage erzeugt keine Phantom-go-Events", () => {
  // Vor der Plan-Umstellung war `usage` eine Zahl; der Übergang darf für
  // unveränderte go-Nutzung kein `usage_changed go: null → 60` erzeugen.
  const prev = [{ name: "Alpha", tier: null, usage: 60, input: 1, output: 2, cachedRead: 0.1, cachedWrite: null }];
  const next = [{ ...base[0], usage: { go: 60, "go-plus": 120 } }];
  assert.deepEqual(buildChanges(prev, next, [], [], "2026-09-28", new Map()), [
    { type: "usage_changed", model: "Alpha", plans: [{ plan: "go-plus", from: null, to: 120 }] },
  ]);
});

const PLAN_PLUS = {
  id: "go-plus",
  name: "Go Plus",
  priceMonthly: 40,
  creditsMonthly: 240,
  sourceUrl: "https://opencode.ai/v2/docs/console/go/",
};

test("buildChanges: neuer Plan → genau ein plan_added zuerst, neue-Plan-Nutzung unterdrückt", () => {
  const prev = [{ name: "Alpha", tier: null, usage: { go: 60 }, input: 1, output: 2, cachedRead: 0.1, cachedWrite: null }];
  const next = [{ name: "Alpha", tier: null, usage: { go: 60, "go-plus": 120 }, input: 1, output: 2, cachedRead: 0.1, cachedWrite: null }];
  const changes = buildChanges(prev, next, [], [], "2026-09-28", new Map(), [PLAN_PLUS]);
  assert.deepEqual(changes, [
    { type: "plan_added", plan: "go-plus", name: "Go Plus", priceMonthly: 40, creditsMonthly: 240 },
  ]);
  assert.equal(changes.filter((c) => c.type === "usage_changed").length, 0, "kein usage_changed mit neuer Plan-Id");
});

test("buildChanges: kein neuer Plan → kein plan_added", () => {
  const prev = [{ name: "Alpha", tier: null, usage: { go: 60, "go-plus": 120 }, input: 1, output: 2, cachedRead: 0.1, cachedWrite: null }];
  const next = [{ name: "Alpha", tier: null, usage: { go: 60, "go-plus": 120 }, input: 1, output: 2, cachedRead: 0.1, cachedWrite: null }];
  assert.deepEqual(buildChanges(prev, next, [], [], "2026-09-28", new Map(), []), []);
});

test("buildChanges: neuer Plan + echte Nutzungsänderung an go → plan_added UND usage_changed (go)", () => {
  const prev = [{ name: "Alpha", tier: null, usage: { go: 60 }, input: 1, output: 2, cachedRead: 0.1, cachedWrite: null }];
  const next = [{ name: "Alpha", tier: null, usage: { go: 120, "go-plus": 240 }, input: 1, output: 2, cachedRead: 0.1, cachedWrite: null }];
  assert.deepEqual(buildChanges(prev, next, [], [], "2026-09-28", new Map(), [PLAN_PLUS]), [
    { type: "plan_added", plan: "go-plus", name: "Go Plus", priceMonthly: 40, creditsMonthly: 240 },
    { type: "usage_changed", model: "Alpha", plans: [{ plan: "go", from: 60, to: 120 }] },
  ]);
});

test("buildChanges: allererster Lauf (prev null) → plan_added für jeden übergebenen Plan", () => {
  assert.deepEqual(buildChanges(null, base, [], [], "2026-09-28", new Map(), [PLAN_PLUS]), [
    { type: "plan_added", plan: "go-plus", name: "Go Plus", priceMonthly: 40, creditsMonthly: 240 },
  ]);
  // Ohne neuen Plan bleibt der Basis-Lauf leer (kein Basis-Snapshot).
  assert.deepEqual(buildChanges(null, base, [], [], "2026-09-28", new Map(), []), []);
});

test("computeDiff: reine Schreibvariante (Bindestrich vs. Leerzeichen) ist kein add/remove", () => {
  const prev = [
    { name: "MiMo V2.5", tier: null, usage: { go: 60 }, input: 0.14, output: 0.28, cachedRead: 0.0028, cachedWrite: null },
    { name: "MiMo V2.5 Pro", tier: null, usage: { go: 15 }, input: 0.435, output: 0.87, cachedRead: 0.003625, cachedWrite: null },
  ];
  const next = [
    { name: "MiMo-V2.5", tier: null, usage: { go: 60 }, input: 0.14, output: 0.28, cachedRead: 0.0028, cachedWrite: null },
    { name: "MiMo-V2.5-Pro", tier: null, usage: { go: 15 }, input: 0.435, output: 0.87, cachedRead: 0.003625, cachedWrite: null },
  ];
  const diff = computeDiff(prev, next);
  assert.deepEqual(diff.added, []);
  assert.deepEqual(diff.removed, []);
  assert.deepEqual(diff.changed, []);
  assert.deepEqual(buildChanges(prev, next, [], [], "2026-09-22", new Map()), []);
});

test("buildChanges: Legacy-firstSeen mit undefined-Key bricht nicht", () => {
  const fs = new Map([[undefined, "2026-08-05"]]);
  assert.deepEqual(buildChanges(base, base, [], [], "2026-09-22", fs), []);
});

test("buildChanges: Schreibvariante mit Preisänderung → price_changed in stabiler Schreibweise", () => {
  const prev = [
    { name: "MiMo V2.5", tier: null, usage: { go: 60 }, input: 0.14, output: 0.28, cachedRead: 0.0028, cachedWrite: null },
  ];
  const next = [
    { name: "MiMo-V2.5", tier: null, usage: { go: 60 }, input: 0.2, output: 0.28, cachedRead: 0.0028, cachedWrite: null },
  ];
  assert.deepEqual(buildChanges(prev, next, [], [], "2026-09-22", new Map()), [
    {
      type: "price_changed",
      model: "MiMo V2.5",
      from: { input: 0.14, output: 0.28, cachedRead: 0.0028, cachedWrite: null, usage: { go: 60 } },
      to: { input: 0.2, output: 0.28, cachedRead: 0.0028, cachedWrite: null, usage: { go: 60 } },
      fields: ["input"],
    },
  ]);
});

test("computeCapabilityDiff/computePrivacyDiff: matchen trotz Schreibvariante", () => {
  const prev = [
    {
      name: "MiMo V2.5",
      tier: null,
      capabilities: { input: ["text"], output: ["text"], reasoning: false, toolCall: true },
      privacy: { training: false, retentionDays: true, validUntil: null },
    },
  ];
  const same = [
    {
      name: "MiMo-V2.5",
      tier: null,
      capabilities: { input: ["text"], output: ["text"], reasoning: false, toolCall: true },
      privacy: { training: false, retentionDays: true, validUntil: null },
    },
  ];
  assert.deepEqual(computeCapabilityDiff(prev, same), []);
  assert.deepEqual(computePrivacyDiff(prev, same), []);
  const changedCaps = [{ ...same[0], capabilities: { input: ["text", "image"], output: ["text"], reasoning: false, toolCall: true } }];
  assert.deepEqual(computeCapabilityDiff(prev, changedCaps).map((d) => d.key), ["MiMo V2.5"]);
});

test("buildChanges: Baseline ohne Vorgänger erzeugt keinen Eintrag", () => {
  assert.deepEqual(buildChanges(null, base, [], []), []);
});

test("buildChanges: model_removed eines nur gestuft beobachteten Modells zählt echte Tage", () => {
  // Regression 2026-10-14: die Historie schlüsselt `firstSeen` mit `modelKey`
  // (inkl. „(Off-Peak)"), das Diff liefert tier-lose Keys — ohne Varianten-
  // Lookup stand fälschlich `days: 0` im Event (DeepSeek V4 Flash Vision Exp).
  const prev = [
    { name: "DeepSeek V4 Flash Vision Exp", tier: "Off-Peak", usage: { go: 15 }, input: 0.15, output: 0.6, cachedRead: 0.003, cachedWrite: null },
    { name: "DeepSeek V4 Flash Vision Exp", tier: "Peak", usage: { go: 15 }, input: 0.3, output: 1.2, cachedRead: 0.006, cachedWrite: null },
  ];
  const fs = new Map([
    ["DeepSeek V4 Flash Vision Exp (Off-Peak)", "2026-08-21"],
    ["DeepSeek V4 Flash Vision Exp (Peak)", "2026-08-21"],
  ]);
  const changes = buildChanges(prev, [], [], [], "2026-10-14", fs);
  assert.deepEqual(
    changes.map((c) => [c.model, c.days]),
    [
      ["DeepSeek V4 Flash Vision Exp", 54],
      ["DeepSeek V4 Flash Vision Exp (Peak)", 54],
    ]
  );
});

test("buildChanges: Off-Peak-Stufe gilt als Normal-Nutzung (kein add/remove, Preisänderung)", () => {
  const prev = [{ name: "Delta", tier: null, usage: { go: 15 }, input: 1, output: 2, cachedRead: 0.1, cachedWrite: null }];
  const next = [
    { name: "Delta", tier: "Off-Peak", usage: { go: 15 }, input: 1.5, output: 2, cachedRead: 0.1, cachedWrite: null },
    { name: "Delta", tier: "Peak", usage: { go: 15 }, input: 3, output: 4, cachedRead: 0.2, cachedWrite: null },
  ];
  const changes = buildChanges(prev, next, [], []);
  assert.deepEqual(changes, [
    {
      type: "model_added",
      model: "Delta (Peak)",
      pricing: { input: 3, output: 4, cachedRead: 0.2, cachedWrite: null, usage: { go: 15 } },
    },
    {
      type: "price_changed",
      model: "Delta",
      from: { input: 1, output: 2, cachedRead: 0.1, cachedWrite: null, usage: { go: 15 } },
      to: { input: 1.5, output: 2, cachedRead: 0.1, cachedWrite: null, usage: { go: 15 } },
      fields: ["input"],
    },
  ]);
});

test("buildChanges: Off-Peak mit Preis- UND Nutzungsänderung → price_changed UND usage_changed", () => {
  const prev = [{ name: "Delta", tier: null, usage: { go: 120 }, input: 1, output: 2, cachedRead: 0.1, cachedWrite: null }];
  const next = [
    { name: "Delta", tier: "Off-Peak", usage: { go: 15 }, input: 1.5, output: 2, cachedRead: 0.1, cachedWrite: null },
    { name: "Delta", tier: "Peak", usage: { go: 15 }, input: 3, output: 4, cachedRead: 0.2, cachedWrite: null },
  ];
  const changes = buildChanges(prev, next, [], []);
  assert.deepEqual(changes, [
    {
      type: "model_added",
      model: "Delta (Peak)",
      pricing: { input: 3, output: 4, cachedRead: 0.2, cachedWrite: null, usage: { go: 15 } },
    },
    {
      type: "price_changed",
      model: "Delta",
      from: { input: 1, output: 2, cachedRead: 0.1, cachedWrite: null, usage: { go: 120 } },
      to: { input: 1.5, output: 2, cachedRead: 0.1, cachedWrite: null, usage: { go: 15 } },
      fields: ["input"],
    },
    { type: "usage_changed", model: "Delta", plans: [{ plan: "go", from: 120, to: 15 }] },
  ]);
});

test("buildChanges: Off-Peak mit NUR Nutzungsänderung erzeugt usage_changed je Stufe", () => {
  const prev = [
    { name: "Delta", tier: "Off-Peak", usage: { go: 15 }, input: 1.5, output: 2, cachedRead: 0.1, cachedWrite: null },
    { name: "Delta", tier: "Peak", usage: { go: 15 }, input: 3, output: 4, cachedRead: 0.2, cachedWrite: null },
  ];
  const next = [
    { name: "Delta", tier: "Off-Peak", usage: { go: 30 }, input: 1.5, output: 2, cachedRead: 0.1, cachedWrite: null },
    { name: "Delta", tier: "Peak", usage: { go: 30 }, input: 3, output: 4, cachedRead: 0.2, cachedWrite: null },
  ];
  assert.deepEqual(buildChanges(prev, next, [], []), [
    { type: "usage_changed", model: "Delta", plans: [{ plan: "go", from: 15, to: 30 }] },
    { type: "usage_changed", model: "Delta (Peak)", plans: [{ plan: "go", from: 15, to: 30 }] },
  ]);
});

test("buildChanges: Modell hinzugefügt (mit Pricing) und Nutzung verschlechtert", () => {
  const next = [
    { ...base[0], usage: { go: 15 } },
    { ...base[1] },
    { name: "Gamma", tier: null, usage: { go: 60 }, input: 1, output: 2, cachedRead: 0.1, cachedWrite: null },
  ];
  const changes = buildChanges(base, next, [], []);
  assert.deepEqual(changes, [
    {
      type: "model_added",
      model: "Gamma",
      pricing: { input: 1, output: 2, cachedRead: 0.1, cachedWrite: null, usage: { go: 60 } },
    },
    { type: "usage_changed", model: "Alpha", plans: [{ plan: "go", from: 60, to: 15 }] },
  ]);
});

test("buildChanges: Nutzungsänderung in mehreren Plänen → EIN Event mit plans-Array", () => {
  const prev = [{ name: "Alpha", tier: null, usage: { go: 15, "go-plus": 60 }, input: 1, output: 2, cachedRead: 0.1, cachedWrite: null }];
  const next = [{ name: "Alpha", tier: null, usage: { go: 30, "go-plus": 120 }, input: 1, output: 2, cachedRead: 0.1, cachedWrite: null }];
  assert.deepEqual(buildChanges(prev, next, [], []), [
    {
      type: "usage_changed",
      model: "Alpha",
      plans: [
        { plan: "go", from: 15, to: 30 },
        { plan: "go-plus", from: 60, to: 120 },
      ],
    },
  ]);
});

test("buildChanges: nur geänderte Pläne landen im plans-Array", () => {
  const prev = [{ name: "Alpha", tier: null, usage: { go: 15, "go-plus": 60 }, input: 1, output: 2, cachedRead: 0.1, cachedWrite: null }];
  const next = [{ name: "Alpha", tier: null, usage: { go: 15, "go-plus": 120 }, input: 1, output: 2, cachedRead: 0.1, cachedWrite: null }];
  assert.deepEqual(buildChanges(prev, next, [], []), [
    { type: "usage_changed", model: "Alpha", plans: [{ plan: "go-plus", from: 60, to: 120 }] },
  ]);
});

test("buildChanges: reine Nutzungsänderung feuert KEIN price_changed", () => {
  const next = [{ ...base[0], usage: { go: 120 } }, { ...base[1] }];
  const changes = buildChanges(base, next, [], []);
  assert.deepEqual(changes, [
    { type: "usage_changed", model: "Alpha", plans: [{ plan: "go", from: 60, to: 120 }] },
  ]);
  assert.equal(changes.some((c) => c.type === "price_changed"), false);
});

test("buildChanges: Preisänderung enthält alte und neue Pricing-Zeile mit fields", () => {
  const next = [{ ...base[0], input: 1.5 }, { ...base[1] }];
  const changes = buildChanges(base, next, [], []);
  assert.deepEqual(changes, [
    {
      type: "price_changed",
      model: "Alpha",
      from: { input: 1, output: 2, cachedRead: 0.1, cachedWrite: null, usage: { go: 60 } },
      to: { input: 1.5, output: 2, cachedRead: 0.1, cachedWrite: null, usage: { go: 60 } },
      fields: ["input"],
    },
  ]);
});

test("splitChange: nur Nutzung → usage_changed (plans-Array), nur Preis → price_changed", () => {
  const p = (o) => ({ input: 1, output: 2, cachedRead: 0.1, cachedWrite: null, usage: { go: 60 }, ...o });
  assert.deepEqual(splitChange({ key: "Alpha", from: p({}), to: p({ usage: { go: 120 } }) }), [
    { type: "usage_changed", model: "Alpha", plans: [{ plan: "go", from: 60, to: 120 }] },
  ]);
  assert.deepEqual(splitChange({ key: "Alpha", from: p({}), to: p({ cachedRead: 0.5 }) }), [
    { type: "price_changed", model: "Alpha", from: p({}), to: p({ cachedRead: 0.5 }), fields: ["cachedRead"] },
  ]);
});

test("splitChange: mehrere geänderte Pläne → ein Event mit allen im plans-Array", () => {
  const from = { input: 1, output: 2, cachedRead: 0.1, cachedWrite: null, usage: { go: 15, "go-plus": 60 } };
  const to = { input: 1, output: 2, cachedRead: 0.1, cachedWrite: null, usage: { go: 30, "go-plus": 120 } };
  assert.deepEqual(splitChange({ key: "Alpha", from, to }), [
    {
      type: "usage_changed",
      model: "Alpha",
      plans: [
        { plan: "go", from: 15, to: 30 },
        { plan: "go-plus", from: 60, to: 120 },
      ],
    },
  ]);
});

test("splitChange: nur ein Plan ändert sich → plans-Array mit genau einem Eintrag", () => {
  const from = { input: 1, output: 2, cachedRead: 0.1, cachedWrite: null, usage: { go: 15, "go-plus": 60 } };
  const to = { input: 1, output: 2, cachedRead: 0.1, cachedWrite: null, usage: { go: 15, "go-plus": 120 } };
  assert.deepEqual(splitChange({ key: "Alpha", from, to }), [
    { type: "usage_changed", model: "Alpha", plans: [{ plan: "go-plus", from: 60, to: 120 }] },
  ]);
});

test("splitChange: unveränderte Nutzung → kein usage_changed (kein leeres plans-Event)", () => {
  const p = (o) => ({ input: 1, output: 2, cachedRead: 0.1, cachedWrite: null, usage: { go: 60, "go-plus": 120 }, ...o });
  assert.deepEqual(splitChange({ key: "Alpha", from: p({}), to: p({ input: 1.5 }) }), [
    { type: "price_changed", model: "Alpha", from: p({}), to: p({ input: 1.5 }), fields: ["input"] },
  ]);
});

test("splitChange: Preis UND Nutzung ändern sich → getrennte Events", () => {
  const from = { input: 1, output: 2, cachedRead: 0.1, cachedWrite: null, usage: { go: 60 } };
  const to = { input: 1, output: 2, cachedRead: 0.5, cachedWrite: null, usage: { go: 120 } };
  assert.deepEqual(splitChange({ key: "Alpha", from, to }), [
    { type: "price_changed", model: "Alpha", from, to, fields: ["cachedRead"] },
    { type: "usage_changed", model: "Alpha", plans: [{ plan: "go", from: 60, to: 120 }] },
  ]);
});

test("splitChange: mehrere Preisfelder werden aufgelistet, Float-Toleranz zählt gleich", () => {
  const from = { input: 1, output: 2, cachedRead: 0.1, cachedWrite: null, usage: { go: 60 } };
  const to = { input: 1.0000000001, output: 2, cachedRead: 0.05, cachedWrite: 0.3, usage: { go: 60 } };
  assert.deepEqual(splitChange({ key: "Alpha", from, to }), [
    { type: "price_changed", model: "Alpha", from, to, fields: ["cachedRead", "cachedWrite"] },
  ]);
});

test("buildChanges: keine Änderungen", () => {
  assert.deepEqual(buildChanges(base, base, [], []), []);
});

test("buildChanges: entferntes Modell mit Tagen aus firstSeen", () => {
  const firstSeen = new Map([["Alpha", "2026-08-01"]]);
  const changes = buildChanges(base, [base[1]], [], [], "2026-08-06", firstSeen);
  assert.deepEqual(changes, [
    {
      type: "model_removed",
      model: "Alpha",
      days: 5,
      pricing: { input: 1, output: 2, cachedRead: 0.1, cachedWrite: null, usage: { go: 60 } },
    },
  ]);
});

test("buildChanges: capabilities_changed innerhalb von 72h nach model_added unterdrückt", () => {
  const prev = [
    { ...base[0], capabilities: { input: ["text"], output: ["text"], reasoning: false, toolCall: false } },
  ];
  const next = [
    { ...base[0], capabilities: { input: ["text"], output: ["text"], reasoning: true, toolCall: true } },
  ];
  const recent = new Map([["Alpha", "2026-08-04"]]);
  assert.deepEqual(buildChanges(prev, next, [], [], "2026-08-06", recent), []);
  const older = new Map([["Alpha", "2026-08-01"]]);
  assert.deepEqual(buildChanges(prev, next, [], [], "2026-08-06", older), [
    {
      type: "capabilities_changed",
      model: "Alpha",
      from: prev[0].capabilities,
      to: next[0].capabilities,
    },
  ]);
});

test("buildChanges: kostenlose Modelle hinzugefügt/entfernt", () => {
  const prevFree = [{ id: "a-free", availableFrom: "2026-08-01" }];
  const nextFree = [
    { id: "a-free", availableFrom: "2026-08-01" },
    { id: "big-pickle", availableFrom: "2026-08-05", name: "Big Pickle" },
  ];
  const added = buildChanges(base, base, prevFree, nextFree, "2026-08-06");
  assert.deepEqual(added, [{ type: "free_added", model: "big-pickle", name: "Big Pickle" }]);

  const removed = buildChanges(base, base, prevFree, [], "2026-08-06");
  assert.deepEqual(removed, [
    { type: "free_removed", model: "a-free", availableFrom: "2026-08-01", until: "2026-08-06" },
  ]);
});

test("buildChanges: capabilities_changed für kostenlose Zen-Modelle", () => {
  const cap = { input: ["text", "image"], output: ["text"], reasoning: true, toolCall: true };
  const prevFree = [{ id: "a-free", availableFrom: "2026-08-01", capabilities: null }];
  const nextFree = [{ id: "a-free", availableFrom: "2026-08-01", capabilities: cap }];
  const changes = buildChanges(base, base, prevFree, nextFree, "2026-08-06");
  assert.deepEqual(changes, [{ type: "capabilities_changed", model: "a-free", from: null, to: cap }]);
});

test("buildChanges: keine capabilities_changed für unveränderte Zen-Modelle", () => {
  const cap = { input: ["text"], output: ["text"], reasoning: false, toolCall: false };
  const prevFree = [{ id: "a-free", availableFrom: "2026-08-01", capabilities: cap }];
  const nextFree = [{ id: "a-free", availableFrom: "2026-08-01", capabilities: { ...cap } }];
  const changes = buildChanges(base, base, prevFree, nextFree, "2026-08-06");
  assert.deepEqual(changes, []);
});

test("buildChanges: privacy_changed bei geänderter Datenaufbewahrung", () => {
  const prev = [{ ...base[0], privacy: { training: false, retentionDays: true, validUntil: null } }];
  const next = [{ ...base[0], privacy: { training: false, retentionDays: 30, validUntil: null } }];
  const changes = buildChanges(prev, next, [], []);
  assert.deepEqual(changes, [
    {
      type: "privacy_changed",
      model: "Alpha",
      from: { training: false, retentionDays: true, validUntil: null },
      to: { training: false, retentionDays: 30, validUntil: null },
    },
  ]);
});

test("buildChanges: privacy_changed bei Wechsel auf 'Not ZDR' (false)", () => {
  const prev = [{ ...base[0], privacy: { training: false, retentionDays: true, validUntil: null } }];
  const next = [{ ...base[0], privacy: { training: false, retentionDays: false, validUntil: null } }];
  const changes = buildChanges(prev, next, [], []);
  assert.deepEqual(changes, [
    {
      type: "privacy_changed",
      model: "Alpha",
      from: { training: false, retentionDays: true, validUntil: null },
      to: { training: false, retentionDays: false, validUntil: null },
    },
  ]);
});

test("buildChanges: reine validUntil-Änderung (ZDR-Verlängerung) erzeugt keinen privacy_changed", () => {
  const prev = [{ ...base[0], privacy: { training: false, retentionDays: true, validUntil: "2026-08-31" } }];
  const next = [{ ...base[0], privacy: { training: false, retentionDays: true, validUntil: "2026-09-30" } }];
  assert.deepEqual(buildChanges(prev, next, [], []), []);
});

test("buildChanges: privacy_changed nur bei Status-Änderung (validUntil zählt nicht)", () => {
  const prev = [{ ...base[0], privacy: { training: false, retentionDays: true, validUntil: "2026-08-31" } }];
  const next = [{ ...base[0], privacy: { training: true, retentionDays: true, validUntil: "2026-09-30" } }];
  const changes = buildChanges(prev, next, [], []);
  assert.equal(changes.length, 1);
  assert.equal(changes[0].type, "privacy_changed");
  assert.deepEqual(changes[0].from, { training: false, retentionDays: true, validUntil: "2026-08-31" });
  assert.deepEqual(changes[0].to, { training: true, retentionDays: true, validUntil: "2026-09-30" });
});

test("buildChanges: kein Baseline-Event bei erstmals vorhandenem privacy", () => {
  const prev = [{ ...base[0] }];
  const next = [{ ...base[0], privacy: { training: false, retentionDays: true, validUntil: null } }];
  assert.deepEqual(buildChanges(prev, next, [], []), []);
});

test("buildChanges: keine privacy_changed bei gleichen Werten", () => {
  const p = { training: false, retentionDays: true, validUntil: null };
  const prev = [{ ...base[0], privacy: p }];
  const next = [{ ...base[0], privacy: { ...p } }];
  assert.deepEqual(buildChanges(prev, next, [], []), []);
});

test("buildChanges: reine validUntil-Änderung bei kostenlosen Modellen erzeugt keinen privacy_changed", () => {
  const prevFree = [{ id: "a-free", availableFrom: "2026-08-01", privacy: { training: true, validUntil: null } }];
  const nextFree = [{ id: "a-free", availableFrom: "2026-08-01", privacy: { training: true, validUntil: "2026-09-30" } }];
  assert.deepEqual(buildChanges(base, base, prevFree, nextFree, "2026-08-06"), []);
});

test("buildChanges: privacy_changed für kostenlose Zen-Modelle", () => {
  const prevFree = [{ id: "a-free", availableFrom: "2026-08-01", privacy: { training: true, validUntil: null } }];
  const nextFree = [{ id: "a-free", availableFrom: "2026-08-01", privacy: { training: false, retentionDays: true, validUntil: null } }];
  const changes = buildChanges(base, base, prevFree, nextFree, "2026-08-06");
  assert.deepEqual(changes, [
    {
      type: "privacy_changed",
      model: "a-free",
      from: { training: true, validUntil: null },
      to: { training: false, retentionDays: true, validUntil: null },
    },
  ]);
});

test("buildChanges: capabilities_changed bei geänderten Fähigkeiten", () => {
  const cap = { input: ["text"], output: ["text"], reasoning: true, toolCall: true };
  const prev = [{ ...base[0], capabilities: null }];
  const next = [{ ...base[0], capabilities: cap }];
  const changes = buildChanges(prev, next, [], []);
  assert.deepEqual(changes, [{ type: "capabilities_changed", model: "Alpha", from: null, to: cap }]);
});

test("computePrivacyDiff: erzeugt privacy_changed nur bei Stufen-Wechsel (Erst-Befüllung/validUntil ohne Event)", () => {
  const withPrivacy = (privacy) => ({ id: "m-1", name: "M 1", privacy });
  const b = withPrivacy({ training: true, retentionDays: undefined, validUntil: null });

  const diff = computePrivacyDiff(
    [b],
    [withPrivacy({ training: false, retentionDays: true, validUntil: null })]
  );
  assert.equal(diff.length, 1);
  assert.equal(diff[0].key, "M 1");
  assert.deepEqual(diff[0].to, { training: false, retentionDays: true, validUntil: null });

  assert.equal(
    computePrivacyDiff(
      [withPrivacy({ training: false, retentionDays: 30, validUntil: null })],
      [withPrivacy({ training: false, retentionDays: true, validUntil: null })]
    ).length,
    1
  );

  assert.deepEqual(
    computePrivacyDiff(
      [withPrivacy({ training: false, retentionDays: true, validUntil: "2026-01-01" })],
      [withPrivacy({ training: false, retentionDays: true, validUntil: "2026-12-31" })]
    ),
    []
  );

  assert.deepEqual(
    computePrivacyDiff(
      [{ id: "m-1", name: "M 1", privacy: undefined }],
      [withPrivacy({ training: false, retentionDays: true, validUntil: null })]
    ),
    []
  );
});

// ---------------------------------------------------------------------------
// Changelog-Speicher (id-basiert)
// ---------------------------------------------------------------------------

test("upsertChangelogJson: ersetzt Eintrag mit gleicher id und entfernt leere Einträge", () => {
  const existing = {
    entries: [
      { id: "2026-08-06T00-00-00Z", date: "2026-08-06", changes: [] },
      { id: "2026-08-05T00-00-00Z", date: "2026-08-05", changes: [{ type: "text", lang: { de: "Alt", en: "Old" } }] },
      { id: "2026-08-04T00-00-00Z", date: "2026-08-04", changes: [] },
      { id: "2026-08-03T00-00-00Z", date: "2026-08-03", changes: [{ type: "text", lang: { de: "Uralt", en: "Ancient" } }] },
    ],
  };
  const result = upsertChangelogJson(existing, "2026-08-05T00-00-00Z", "2026-08-05", [
    { type: "text", lang: { de: "Neu", en: "New" } },
  ]);
  assert.equal(result.entries.length, 2);
  assert.equal(result.entries[0].id, "2026-08-05T00-00-00Z");
  assert.deepEqual(result.entries[0].changes, [{ type: "text", lang: { de: "Neu", en: "New" } }]);
  assert.equal(result.entries[1].id, "2026-08-03T00-00-00Z");
});

test("upsertChangelogJson: fügt bei leeren Änderungen keinen Eintrag hinzu", () => {
  const existing = {
    entries: [{ id: "2026-08-05T00-00-00Z", date: "2026-08-05", changes: [{ type: "text", lang: { de: "x", en: "x" } }] }],
  };
  const result = upsertChangelogJson(existing, "2026-08-06T00-00-00Z", "2026-08-06", []);
  assert.equal(result.entries.length, 1);
  assert.equal(result.entries[0].id, "2026-08-05T00-00-00Z");
});

test("upsertChangelogJson: leere Änderungen ersetzen den Eintrag derselben id nicht", () => {
  const existing = {
    entries: [
      {
        id: "2026-08-07T00-00-00Z",
        date: "2026-08-07",
        changes: [{ type: "usage_changed", model: "DeepSeek V4 Flash", plans: [{ plan: "go", from: 60, to: 120 }] }],
      },
      { id: "2026-08-05T00-00-00Z", date: "2026-08-05", changes: [{ type: "text", lang: { de: "Initialversion", en: "Initial version" } }] },
    ],
  };
  const result = upsertChangelogJson(existing, "2026-08-07T00-00-00Z", "2026-08-07", []);
  assert.equal(result.entries.length, 2);
  assert.equal(result.entries[0].id, "2026-08-07T00-00-00Z");
  assert.equal(result.entries[0].changes[0].model, "DeepSeek V4 Flash");
});

test("upsertChangelogJson: verschiedene Run-ids → eigene Einträge (kein Day-Merge)", () => {
  const existing = {
    entries: [
      {
        id: "2026-08-07T06-00-00Z",
        date: "2026-08-07",
        changes: [{ type: "usage_changed", model: "Alpha", plans: [{ plan: "go", from: 60, to: 120 }] }],
      },
    ],
  };
  const result = upsertChangelogJson(
    existing,
    "2026-08-07T14-00-00Z",
    "2026-08-07",
    [{ type: "free_added", model: "big-pickle" }, { type: "usage_changed", model: "Alpha", plans: [{ plan: "go", from: 120, to: 60 }] }]
  );
  assert.equal(result.entries.length, 2);
  assert.equal(result.entries[0].id, "2026-08-07T14-00-00Z");
  assert.equal(result.entries[1].id, "2026-08-07T06-00-00Z");
});

test("Privacy-Flip-Flop am selben Tag: beide Changelog-Einträge bleiben bestehen (kein Pruning)", () => {
  const flip = {
    type: "privacy_changed",
    model: "Gemini 4 Argon",
    from: { training: false, retentionDays: 55, validUntil: null },
    to: { training: true, retentionDays: 55, validUntil: null },
  };
  const revert = {
    type: "privacy_changed",
    model: "Gemini 4 Argon",
    from: { training: true, retentionDays: 55, validUntil: null },
    to: { training: false, retentionDays: 55, validUntil: null },
  };
  const afterFirst = upsertChangelogJson({ entries: [] }, "2026-12-14T07-09-02Z", "2026-12-14", [flip]);
  const result = upsertChangelogJson(afterFirst, "2026-12-14T13-05-09Z", "2026-12-14", [revert]);
  assert.equal(result.entries.length, 2);
  assert.equal(result.entries[0].id, "2026-12-14T13-05-09Z");
  assert.equal(result.entries[1].id, "2026-12-14T07-09-02Z");
  assert.deepEqual(result.entries[1].changes, [flip]);
  assert.deepEqual(result.entries[0].changes, [revert]);
  assert.equal(scrapeModule.pruneTransientExpiry, undefined);
});

test("mergeChanges: gleiche type+model → neuestes gewinnt, neue Events werden angehängt", () => {
  const a = { type: "price_changed", model: "Alpha", from: { input: 1 }, to: { input: 2 }, fields: ["input"] };
  const b = { type: "price_changed", model: "Alpha", from: { input: 2 }, to: { input: 1.5 }, fields: ["input"] };
  const c = { type: "usage_changed", model: "Alpha", plans: [{ plan: "go", from: 60, to: 120 }] };
  assert.deepEqual(mergeChanges([a], [b, c]), [b, c]);
  assert.deepEqual(mergeChanges([c], [a]), [c, a]);
});

test("mergeChanges: verschiedene Typen/Modelle bleiben erhalten, ersetzte behalten Position", () => {
  const a = { type: "free_added", model: "big-pickle" };
  const b = { type: "price_changed", model: "Alpha", from: { input: 1 }, to: { input: 2 }, fields: ["input"] };
  const c = { type: "text", lang: { de: "x", en: "x" } };
  const d = { type: "text", lang: { de: "y", en: "y" } };
  assert.deepEqual(mergeChanges([a, c], [b, d]), [a, d, b]);
});

test("normalizeChangelogIds: weist fehlendes id = date zu, vorhandene bleiben", () => {
  const out = normalizeChangelogIds({
    entries: [
      { date: "2026-08-15", changes: [{ type: "text", lang: { en: "Initial", de: "Start" } }] },
      { id: "2026-08-16T10-00-00Z", date: "2026-08-16", changes: [{ type: "text", lang: { en: "x", de: "x" } }] },
    ],
  });
  assert.equal(out.entries[0].id, "2026-08-15");
  assert.equal(out.entries[1].id, "2026-08-16T10-00-00Z");
});

// ---------------------------------------------------------------------------
// Changelog-Validierung
// ---------------------------------------------------------------------------

test("validateChangelog: gültiger Changelog mit allen Event-Typen (neue Form)", () => {
  const changelog = {
    entries: [
      {
        id: "2026-08-05T00-00-00Z",
        date: "2026-08-05",
        changes: [{ type: "text", lang: { de: "Initialversion", en: "Initial version" } }],
      },
      {
        id: "2026-08-06T00-00-00Z",
        date: "2026-08-06",
        changes: [
          {
            type: "model_added",
            model: "Gamma",
            pricing: { input: 1, output: 2, cachedRead: 0.1, cachedWrite: null, usage: { go: 60, "go-plus": 120 } },
          },
          {
            type: "model_removed",
            model: "Alpha",
            days: 5,
            pricing: { input: 1, output: 2, cachedRead: 0.1, cachedWrite: null, usage: { go: 60 } },
          },
          {
            type: "price_changed",
            model: "Beta",
            from: { input: 1, output: 2, cachedRead: 0.1, cachedWrite: null, usage: { go: 15 } },
            to: { input: 1, output: 2, cachedRead: 0.5, cachedWrite: null, usage: { go: 15 } },
            fields: ["cachedRead"],
          },
          { type: "usage_changed", model: "Beta", plans: [{ plan: "go", from: 15, to: 60 }] },
          {
            type: "capabilities_changed",
            model: "Grok 4.7",
            from: null,
            to: { input: ["text", "image"], output: ["text"], reasoning: true, toolCall: true },
          },
          {
            type: "privacy_changed",
            model: "DeepSeek V4 Flash",
            from: { training: false, retentionDays: 0, validUntil: "2026-08-31" },
            to: { training: false, retentionDays: 0, validUntil: "2026-09-30" },
          },
          { type: "free_added", model: "big-pickle" },
          { type: "free_removed", model: "a-free", availableFrom: "2026-08-01", until: "2026-08-06" },
          { type: "plan_added", plan: "go-plus", name: "Go Plus", priceMonthly: 40, creditsMonthly: 240 },
        ],
      },
    ],
  };
  assert.doesNotThrow(() => validateChangelog(changelog));
});

test("validateChangelog: Legacy-Formen (Skalar-usage, usage_changed ohne plans) werden abgelehnt", () => {
  const wrap = (change) => ({
    entries: [{ id: "2026-08-06T00-00-00Z", date: "2026-08-06", changes: [change] }],
  });
  assert.throws(() =>
    validateChangelog(
      wrap({
        type: "model_added",
        model: "Gamma",
        pricing: { input: 1, output: 2, cachedRead: 0.1, cachedWrite: null, usage: 60 },
      })
    )
  );
  assert.throws(() => validateChangelog(wrap({ type: "usage_changed", model: "Beta", from: 15, to: 60 })));
});

test("validateChangelog: usage_changed akzeptiert nur die plans-Form", () => {
  assert.doesNotThrow(() =>
    validateChangelog({
      entries: [
        {
          id: "2026-08-06T00-00-00Z",
          date: "2026-08-06",
          changes: [
            { type: "usage_changed", model: "A", plans: [{ plan: "go", from: 15, to: 30 }] },
            {
              type: "usage_changed",
              model: "B",
              plans: [
                { plan: "go", from: 15, to: 30 },
                { plan: "go-plus", from: 60, to: 120 },
              ],
            },
          ],
        },
      ],
    })
  );
  const wrap = (change) => ({
    entries: [{ id: "2026-08-06T00-00-00Z", date: "2026-08-06", changes: [change] }],
  });
  // Skalar ohne Plan und die frühere plan-Form sind keine gültigen Events mehr.
  assert.throws(() => validateChangelog(wrap({ type: "usage_changed", model: "C", from: 15, to: 60 })));
  assert.throws(() => validateChangelog(wrap({ type: "usage_changed", model: "D", plan: "go", from: 15, to: 60 })));
});

test("validateChangelog: plan_added akzeptiert die vollständige Form, lehnt unvollständige ab", () => {
  const wrap = (change) => ({
    entries: [{ id: "2026-09-28T00-00-00Z", date: "2026-09-28", changes: [change] }],
  });
  assert.doesNotThrow(() =>
    validateChangelog(
      wrap({ type: "plan_added", plan: "go-plus", name: "Go Plus", priceMonthly: 40, creditsMonthly: 240 })
    )
  );
  assert.throws(() => validateChangelog(wrap({ type: "plan_added", plan: "go-plus" })));
  assert.throws(() =>
    validateChangelog(wrap({ type: "plan_added", plan: "go-plus", name: "Go Plus", priceMonthly: 40 }))
  );
  assert.throws(() =>
    validateChangelog(wrap({ type: "plan_added", plan: "go-plus", name: "Go Plus", creditsMonthly: 240 }))
  );
  assert.throws(() =>
    validateChangelog(wrap({ type: "plan_added", name: "Go Plus", priceMonthly: 40, creditsMonthly: 240 }))
  );
  assert.throws(() =>
    validateChangelog(wrap({ type: "plan_added", plan: "go-plus", name: "Go Plus", priceMonthly: 0, creditsMonthly: 240 }))
  );
});

test("validateChangelog: usage_changed mit leerem plans, Legacy-Feldern oder ungültigem Wert bricht", () => {
  const wrap = (change) => ({
    entries: [{ id: "2026-08-06T00-00-00Z", date: "2026-08-06", changes: [change] }],
  });
  assert.throws(() => validateChangelog(wrap({ type: "usage_changed", model: "A", plans: [] })));
  assert.throws(() => validateChangelog(wrap({ type: "usage_changed", model: "A" })));
  assert.throws(() =>
    validateChangelog(
      wrap({ type: "usage_changed", model: "A", plans: [{ plan: "go", from: 15, to: 30 }], from: 15 })
    )
  );
  assert.throws(() => validateChangelog(wrap({ type: "usage_changed", model: "A", from: 15 })));
  assert.throws(() =>
    validateChangelog(wrap({ type: "usage_changed", model: "A", plans: [{ plan: "go", from: -1, to: 30 }] }))
  );
});

test("validateChangelog: fehlende fields, leere fields, ungültige usage brechen", () => {
  assert.throws(() =>
    validateChangelog({
      entries: [
        {
          id: "2026-08-06T00-00-00Z",
          date: "2026-08-06",
          changes: [
            {
              type: "price_changed",
              model: "X",
              from: { input: 1, output: 2, cachedRead: 0.1, cachedWrite: null, usage: { go: 60 } },
              to: { input: 1.5, output: 2, cachedRead: 0.1, cachedWrite: null, usage: { go: 60 } },
            },
          ],
        },
      ],
    })
  );
  assert.throws(() =>
    validateChangelog({
      entries: [
        {
          id: "2026-08-06T00-00-00Z",
          date: "2026-08-06",
          changes: [{ type: "price_changed", model: "X", from: {}, to: {}, fields: [] }],
        },
      ],
    })
  );
  assert.throws(() =>
    validateChangelog({
      entries: [
        {
          id: "2026-08-06T00-00-00Z",
          date: "2026-08-06",
          changes: [{ type: "usage_changed", model: "X", plans: [{ plan: "go", from: -1, to: 60 }] }],
        },
      ],
    })
  );
});

test("validateChangelog: leere Einträge, unbekannte Typen und fehlende Felder brechen", () => {
  assert.throws(() => validateChangelog({ entries: [{ id: "2026-08-06T00-00-00Z", date: "2026-08-06", changes: [] }] }));
  assert.throws(() =>
    validateChangelog({ entries: [{ id: "2026-08-06T00-00-00Z", date: "2026-08-06", changes: [{ type: "baseline", modelCount: 1 }] }] })
  );
  assert.throws(() =>
    validateChangelog({ entries: [{ id: "2026-08-06T00-00-00Z", date: "2026-08-06", changes: [{ type: "model_added", model: "X" }] }] })
  );
  assert.throws(() =>
    validateChangelog({ entries: [{ id: "2026-08-06T00-00-00Z", date: "2026-08-06", changes: [{ type: "text", text: "no lang map" }] }] })
  );
  assert.throws(() =>
    validateChangelog({
      entries: [{ id: "2026-08-06T00-00-00Z", date: "2026-08-06", changes: [{ type: "model_removed", model: "X", days: -1 }] }],
    })
  );
  assert.throws(() =>
    validateChangelog({
      entries: [
        {
          id: "2026-08-06T00-00-00Z",
          date: "2026-08-06",
          changes: [{ type: "capabilities_changed", model: "X", from: null, to: { input: ["text"] } }],
        },
      ],
    })
  );
});

// ---------------------------------------------------------------------------
// Snapshot-Validierung
// ---------------------------------------------------------------------------

const SNAPSHOT_PLANS = [
  { id: "go", name: "Go", priceMonthly: 10, creditsMonthly: 60, sourceUrl: "https://opencode.ai/v2/docs/console/go/" },
  { id: "go-plus", name: "Go Plus", priceMonthly: 40, creditsMonthly: 240, sourceUrl: "https://opencode.ai/v2/docs/console/go/" },
];

test("validateSnapshot: gültiger Snapshot (alle Modelle mit Token-Stats)", () => {
  const snapshot = {
    fetchedAt: "2026-08-05T00:00:00.000Z",
    sourceUrl: "https://opencode.ai/v2/docs/console/go/",
    freeModelsSourceUrl: "https://opencode.ai/v2/docs/console/models/",
    capabilitiesSourceUrl: "https://models.dev",
    sourceLang: "de",
    plans: SNAPSHOT_PLANS,
    peakRules: {},
    holidayCalendars: {},
    models: parseHtml(fixture).map((m) => ({ ...m, contextWindow: null })),
    freeModels: [
      {
        id: "big-pickle",
        fullId: "opencode/big-pickle",
        availableFrom: "2026-08-05",
        capabilities: null,
        contextWindow: null,
        privacy: { training: true, validUntil: null },
      },
    ],
  };
  assert.doesNotThrow(() => validateSnapshot(snapshot));
});

test("validateSnapshot: fehlende Token-Stats (pattern) brechen die Validierung", () => {
  const models = parseHtml(fixture);
  const withUsage = models.find((m) => Object.values(m.usage).some((v) => v !== null));
  const withoutPattern = { ...withUsage, pattern: null, contextWindow: null };
  const snapshot = {
    fetchedAt: "2026-08-05T00:00:00.000Z",
    sourceUrl: "https://opencode.ai/v2/docs/console/go/",
    freeModelsSourceUrl: "https://opencode.ai/v2/docs/console/models/",
    capabilitiesSourceUrl: "https://models.dev",
    sourceLang: "de",
    plans: SNAPSHOT_PLANS,
    peakRules: {},
    holidayCalendars: {},
    models: [withoutPattern],
    freeModels: [],
  };
  assert.throws(() => validateSnapshot(snapshot));
});

test("validateSnapshot: kostenlose Zeile (Preise 0, usage null) ohne Token-Stats ist gültig", () => {
  const snapshot = {
    fetchedAt: "2026-08-05T00:00:00.000Z",
    sourceUrl: "https://opencode.ai/v2/docs/console/go/",
    freeModelsSourceUrl: "https://opencode.ai/v2/docs/console/models/",
    capabilitiesSourceUrl: "https://models.dev",
    sourceLang: "de",
    plans: SNAPSHOT_PLANS,
    peakRules: {},
    holidayCalendars: {},
    models: [
      {
        name: "Ox Alpha Free",
        tier: null,
        input: 0,
        output: 0,
        cachedRead: 0,
        cachedWrite: 0,
        usage: { go: null, "go-plus": null },
        pattern: null,
        capabilities: null,
        contextWindow: null,
        privacy: { training: true, validUntil: null },
      },
    ],
    freeModels: [],
  };
  assert.doesNotThrow(() => validateSnapshot(snapshot));
});

test("validateSnapshot: kostenloses Modell ohne privacy bricht", () => {
  const snapshot = {
    fetchedAt: "2026-08-05T00:00:00.000Z",
    sourceUrl: "https://opencode.ai/v2/docs/console/go/",
    freeModelsSourceUrl: "https://opencode.ai/v2/docs/console/models/",
    capabilitiesSourceUrl: "https://models.dev",
    sourceLang: "de",
    plans: SNAPSHOT_PLANS,
    peakRules: {},
    holidayCalendars: {},
    models: parseHtml(fixture).map((m) => ({ ...m, contextWindow: null })),
    freeModels: [{ id: "big-pickle", fullId: "opencode/big-pickle", availableFrom: "2026-08-05", capabilities: null, contextWindow: null }],
  };
  assert.throws(() => validateSnapshot(snapshot));
});

test("validateSnapshot: kostenloses Modell ohne fullId bricht", () => {
  const snapshot = {
    fetchedAt: "2026-08-05T00:00:00.000Z",
    sourceUrl: "https://opencode.ai/v2/docs/console/go/",
    freeModelsSourceUrl: "https://opencode.ai/v2/docs/console/models/",
    capabilitiesSourceUrl: "https://models.dev",
    sourceLang: "de",
    plans: SNAPSHOT_PLANS,
    peakRules: {},
    holidayCalendars: {},
    models: parseHtml(fixture).map((m) => ({ ...m, contextWindow: null })),
    freeModels: [
      {
        id: "big-pickle",
        availableFrom: "2026-08-05",
        capabilities: null,
        contextWindow: null,
        privacy: { training: true, validUntil: null },
      },
    ],
  };
  assert.throws(() => validateSnapshot(snapshot));
});

test("validateSnapshot: Plan-Id ist frei (kein enum) — künftige Pläne validieren", () => {
  const snapshot = {
    fetchedAt: "2026-08-05T00:00:00.000Z",
    sourceUrl: "https://opencode.ai/v2/docs/console/go/",
    freeModelsSourceUrl: "https://opencode.ai/v2/docs/console/models/",
    capabilitiesSourceUrl: "https://models.dev",
    sourceLang: "de",
    plans: [...SNAPSHOT_PLANS, { id: "go-ultra", name: "Go Ultra", priceMonthly: 100, creditsMonthly: 1000, sourceUrl: "https://opencode.ai/v2/docs/console/go/" }],
    peakRules: {},
    holidayCalendars: {},
    // Ein künftiger Plan liefert für jedes Modell eine Nutzung — die
    // usage-Schlüssel müssen exakt den Plan-Ids entsprechen. Der Wert spiegelt
    // die bestehende go-Nutzung (kostenlose Zeilen bleiben null).
    models: parseHtml(fixture).map((m) => ({ ...m, contextWindow: null, usage: { ...m.usage, "go-ultra": m.usage.go } })),
    freeModels: [],
  };
  assert.doesNotThrow(() => validateSnapshot(snapshot));
});

test("validateSnapshot: usage-Schlüssel müssen exakt die Plan-Ids sein", () => {
  const base = {
    fetchedAt: "2026-08-05T00:00:00.000Z",
    sourceUrl: "https://opencode.ai/v2/docs/console/go/",
    freeModelsSourceUrl: "https://opencode.ai/v2/docs/console/models/",
    capabilitiesSourceUrl: "https://models.dev",
    sourceLang: "de",
    plans: SNAPSHOT_PLANS,
    peakRules: {},
    holidayCalendars: {},
    models: parseHtml(fixture).map((m) => ({ ...m, contextWindow: null })),
    freeModels: [],
  };
  assert.doesNotThrow(() => validateSnapshot(base));
  // Fehlender Plan-Schlüssel → rot.
  const missing = structuredClone(base);
  delete missing.models[0].usage.go;
  assert.throws(() => validateSnapshot(missing), /usage-Schlüssel/);
  // Unbekannter Plan-Schlüssel → rot.
  const extra = structuredClone(base);
  extra.models[0].usage.phantom = 5;
  assert.throws(() => validateSnapshot(extra), /usage-Schlüssel/);
});

test("validateSnapshot: Free-Modelle tragen keine Plan-Dimension (usage/plan/allowances)", () => {
  const makeSnapshot = (freeExtra) => ({
    fetchedAt: "2026-08-05T00:00:00.000Z",
    sourceUrl: "https://opencode.ai/v2/docs/console/go/",
    freeModelsSourceUrl: "https://opencode.ai/v2/docs/console/models/",
    capabilitiesSourceUrl: "https://models.dev",
    sourceLang: "de",
    plans: SNAPSHOT_PLANS,
    peakRules: {},
    holidayCalendars: {},
    models: parseHtml(fixture).map((m) => ({ ...m, contextWindow: null })),
    freeModels: [
      {
        id: "big-pickle",
        fullId: "opencode/big-pickle",
        availableFrom: "2026-08-05",
        capabilities: null,
        contextWindow: null,
        privacy: { training: true, validUntil: null },
        ...freeExtra,
      },
    ],
  });
  assert.doesNotThrow(() => validateSnapshot(makeSnapshot()));
  for (const key of ["usage", "plan", "plans", "allowances"]) {
    assert.throws(() => validateSnapshot(makeSnapshot({ [key]: key === "usage" ? { go: 60 } : "go" })));
  }
});

// Der §1-Suffix im historischen Testnamen bleibt als Spur der alten Spezifikation;
// geprüft werden die aktuellen `PeakRuleSchema`-/`HolidayCalendarSchema`-/
// `SnapshotSchema`-Invarianten aus `scripts/scrape.mjs`.
test("validateSnapshot: peakRules + holidayCalendars (Invarianten §1)", () => {
  const base = () => ({
    fetchedAt: "2026-08-05T00:00:00.000Z",
    sourceUrl: "https://opencode.ai/v2/docs/console/go/",
    freeModelsSourceUrl: "https://opencode.ai/v2/docs/console/models/",
    capabilitiesSourceUrl: "https://models.dev",
    sourceLang: "de",
    plans: SNAPSHOT_PLANS,
    peakRules: {},
    holidayCalendars: {},
    models: parseHtml(fixture).map((m) => ({ ...m, contextWindow: null })),
    freeModels: [],
  });
  const rule = () => ({
    timezone: "Asia/Shanghai",
    peak: { days: [1, 2, 3, 4, 5], windowsUtc: [[1, 4], [6, 10]] },
    offPeak: { days: [6, 7], allDay: true },
  });
  const withRule = (mutate) => {
    const snapshot = base();
    const r = rule();
    mutate(r, snapshot);
    snapshot.peakRules = { deepseekv4flash: r };
    return snapshot;
  };
  // Gültig mit und ohne Feiertags-Referenz; `holidayCalendars` ist optional und
  // darf ganz fehlen (die Quelle nennt keine Feiertage).
  assert.doesNotThrow(() => validateSnapshot(withRule(() => {})));
  const noCalendars = withRule(() => {});
  delete noCalendars.holidayCalendars;
  assert.doesNotThrow(() => validateSnapshot(noCalendars));
  assert.doesNotThrow(() =>
    validateSnapshot(
      withRule((r, s) => {
        r.holidays = { policy: "off-peak", calendar: "china" };
        s.holidayCalendars = { china: { dates: ["2026-01-01", "2026-10-07"], coveredThrough: "2026-12-31" } };
      })
    )
  );
  // `holidays.calendar` muss existieren.
  assert.throws(
    () => validateSnapshot(withRule((r) => { r.holidays = { policy: "off-peak", calendar: "china" }; })),
    /fehlt in holidayCalendars/
  );
  // offPeak.days leer / Duplikate / disjunkt / Union {1..7}.
  assert.throws(() => validateSnapshot(withRule((r) => { r.peak.days = [1, 2, 3, 4, 5, 6, 7]; r.offPeak.days = []; })));
  assert.throws(() => validateSnapshot(withRule((r) => { r.peak.days = [1, 1, 2, 3, 4, 5]; })));
  assert.throws(() => validateSnapshot(withRule((r) => { r.offPeak.days = [5, 6, 7]; })));
  assert.throws(() => validateSnapshot(withRule((r) => { r.peak.days = [1, 2]; r.offPeak.days = [6, 7]; })));
  // timezone muss ein gültiger IANA-Name sein.
  assert.throws(() => validateSnapshot(withRule((r) => { r.timezone = "Mars/Olympus"; })));
  // Fenster: Überlappung, Reihenfolge, start < end, nicht leer.
  assert.throws(() => validateSnapshot(withRule((r) => { r.peak.windowsUtc = [[1, 6], [4, 10]]; })));
  assert.throws(() => validateSnapshot(withRule((r) => { r.peak.windowsUtc = [[6, 10], [1, 4]]; })));
  assert.throws(() => validateSnapshot(withRule((r) => { r.peak.windowsUtc = [[4, 4]]; })));
  assert.throws(() => validateSnapshot(withRule((r) => { r.peak.windowsUtc = []; })));
  // Feiertagskalender: streng aufsteigend, alle ≤ coveredThrough.
  const withCal = (cal) => {
    const s = base();
    s.holidayCalendars = { china: cal };
    return s;
  };
  assert.throws(() =>
    validateSnapshot(withCal({ dates: ["2026-10-07", "2026-01-01"], coveredThrough: "2026-12-31" }))
  );
  assert.throws(() =>
    validateSnapshot(withCal({ dates: ["2026-10-07", "2027-01-01"], coveredThrough: "2026-12-31" }))
  );
  assert.throws(() => validateSnapshot(withCal({ dates: [], coveredThrough: "2026-12-31" })));
});

test("buildChanges: free_added/free_removed sind plan-unabhängig (kein plan/plans)", () => {
  const prevFree = [{ id: "a-free", availableFrom: "2026-08-01" }];
  const nextFree = [
    { id: "a-free", availableFrom: "2026-08-01" },
    { id: "big-pickle", availableFrom: "2026-08-05", name: "Big Pickle" },
  ];
  const added = buildChanges(base, base, prevFree, nextFree, "2026-08-06");
  const removed = buildChanges(base, base, prevFree, [], "2026-08-06");
  for (const c of [...added, ...removed]) {
    assert.equal("plan" in c, false, `${c.type} darf kein plan-Feld haben`);
    assert.equal("plans" in c, false, `${c.type} darf kein plans-Feld haben`);
  }
  assert.deepEqual(added, [{ type: "free_added", model: "big-pickle", name: "Big Pickle" }]);
  assert.deepEqual(removed, [
    { type: "free_removed", model: "a-free", availableFrom: "2026-08-01", until: "2026-08-06" },
  ]);
});

// ---------------------------------------------------------------------------
// models.dev-Anreicherung
// ---------------------------------------------------------------------------

test("enrichCapabilities: löst über den opencode-Provider auf", () => {
  const models = [{ name: "Grok 4.7", tier: null }];
  const opencodeModels = {
    "grok-4.7": {
      id: "grok-4.7",
      name: "Grok 4.7",
      reasoning: true,
      tool_call: true,
      modalities: { input: ["text", "image"], output: ["text"] },
    },
  };
  const enriched = enrichCapabilities(models, opencodeModels, {});
  assert.deepEqual(enriched[0].capabilities, {
    input: ["text", "image"],
    output: ["text"],
    reasoning: true,
    toolCall: true,
  });
});

test("enrichCapabilities: fällt auf kanonische Metadaten zurück", () => {
  const models = [{ name: "MiMo V2.5", tier: null }];
  const metadataModels = {
    "xiaomi/mimo-v2.5": {
      id: "xiaomi/mimo-v2.5",
      name: "MiMo-V2.5",
      modalities: { input: ["text", "image", "audio", "video"], output: ["text"] },
    },
  };
  const enriched = enrichCapabilities(models, {}, metadataModels);
  assert.deepEqual(enriched[0].capabilities, {
    input: ["text", "image", "audio", "video"],
    output: ["text"],
    reasoning: false,
    toolCall: false,
  });
});

test("enrichCapabilities: lässt capabilities null bei unbekanntem Modell", () => {
  const models = [{ name: "Völlig Unbekannt", tier: null }];
  const enriched = enrichCapabilities(models, {}, {});
  assert.equal(enriched[0].capabilities, null);
});

test("enrichCapabilities: befüllt provider aus dem models.dev-id-Prefix", () => {
  const models = [{ name: "Grok 4.7", tier: null }];
  const metadataModels = {
    "xai/grok-4.7": {
      id: "xai/grok-4.7",
      name: "Grok 4.7",
      modalities: { input: ["text"], output: ["text"] },
    },
  };
  const enriched = enrichCapabilities(models, {}, metadataModels);
  assert.equal(enriched[0].provider, "xAI");
});

test("enrichCapabilities: provider null ohne ableitbaren Prefix", () => {
  const models = [{ name: "Intern", tier: null }];
  const opencodeModels = {
    intern: { id: "intern", name: "Intern", modalities: { input: ["text"], output: ["text"] } },
  };
  const enriched = enrichCapabilities(models, opencodeModels, {});
  assert.equal(enriched[0].provider, null);
});

test("enrichCapabilities: mappt glm-flash-Familie auf Z.ai (kein Glm-Flash-Fallback)", () => {
  const models = [{ name: "GLM-5.3-Flash", tier: null }];
  const opencodeModels = {
    "glm-5.3-flash": {
      id: "glm-5.3-flash",
      name: "GLM-5.3-Flash",
      family: "glm-flash",
      modalities: { input: ["text"], output: ["text"] },
    },
  };
  const enriched = enrichCapabilities(models, opencodeModels, {});
  assert.equal(enriched[0].provider, "Z.ai");
});

test("enrichCapabilities: mappt muse-Familie auf Meta (konsistent mit muse-free)", () => {
  const models = [{ name: "Muse Spark 1.3 Contributor", tier: null }];
  const opencodeModels = {
    "muse-spark-1.3": {
      id: "muse-spark-1.3",
      name: "Muse Spark 1.3 Contributor",
      family: "muse",
      modalities: { input: ["text"], output: ["text"] },
    },
  };
  const enriched = enrichCapabilities(models, opencodeModels, {});
  assert.equal(enriched[0].provider, "Meta");
});

test("enrichCapabilities: Stealth-IDs bekommen OpenCode Stealth (Vorrang vor models.dev)", () => {
  const models = [{ name: "Union Alpha Free", tier: null }];
  const goModels = {
    "union-alpha": { id: "union-alpha", name: "Union Alpha Free", family: "alpha" },
  };
  const enriched = enrichCapabilities(models, {}, {}, goModels);
  assert.equal(enriched[0].id, "opencode-go/union-alpha");
  assert.equal(enriched[0].provider, "OpenCode Stealth");
});

test("enrichCapabilities: Space Bunny Free (Go-Preiszeile) → OpenCode Stealth", () => {
  const models = [{ name: "Space Bunny Free", tier: null }];
  const goModels = {
    "space-bunny-free": { id: "space-bunny-free", name: "Space Bunny Free", family: "space-bunny" },
  };
  const enriched = enrichCapabilities(models, {}, {}, goModels);
  assert.equal(enriched[0].id, "opencode-go/space-bunny-free");
  assert.equal(enriched[0].provider, "OpenCode Stealth");
});

test("computeCapabilityDiff: erkennt Änderung und ignoriert gleiche Werte", () => {
  const cap = { input: ["text"], output: ["text"], reasoning: false, toolCall: false };
  const prev = [{ name: "Alpha", tier: null, capabilities: null }];
  const next = [{ name: "Alpha", tier: null, capabilities: cap }];
  assert.deepEqual(computeCapabilityDiff(prev, next), [{ key: "Alpha", from: null, to: cap }]);
  assert.deepEqual(computeCapabilityDiff(next, next), []);
  assert.deepEqual(
    computeCapabilityDiff([{ name: "Alpha" }], [{ name: "Alpha", capabilities: null }]),
    []
  );
});

// ---------------------------------------------------------------------------
// Zen-Free-Models
// ---------------------------------------------------------------------------

test("parseZenEndpointIds: mappt normalisierten Modellnamen → Model-ID", () => {
  const ids = parseZenEndpointIds(zenFixture);
  assert.equal(ids.get("bigpickle"), "big-pickle");
  assert.equal(ids.get("mimov2.5free"), "mimo-v2.5-free");
  assert.equal(ids.get("nemotron3.5lightningfree"), "nemotron-3.5-lightning-free");
  assert.equal(ids.get("jev1.13free"), "jev-1.13-free");
  assert.equal(ids.size, 88);
});

test("extractFreeModelsFromDocs: extrahiert nur die kostenlosen Modelle aus Endpoints + Pricing", () => {
  assert.deepEqual(extractFreeModelsFromDocs(zenFixture), [
    "big-pickle",
    "exo-free",
    "jev-1.13-free",
    "ling-3.0-flash-fin-free",
    "ling-3.1-flash-free",
    "longcat-2.5-preview-free",
    "mimo-v2.5-free",
    "mimo-v2.6-flash-free",
    "muse-spark-1.3-contributor-free",
    "nemotron-3-ultra-free",
    "nemotron-3.5-lightning-free",
    "space-bunny-free",
    "step-5-preview-free",
  ]);
});

test("extractFreeModelsFromDocs: ignoriert kostenpflichtige Modelle", () => {
  const free = extractFreeModelsFromDocs(zenFixture);
  assert.ok(!free.includes("deepseek-v4-flash"));
  assert.ok(!free.includes("minimax-m3"));
  assert.ok(!free.includes("jev-1.13"));
});

test("extractFreeModelsFromDocs: erkennt deutsche „Kostenlos“-Zeilen (z. B. Jev 1.13 Free, Kompatibilität)", () => {
  const html = `<!DOCTYPE html><html><body>
<h2 id="endpunkte">Endpunkte</h2>
<table><thead><tr><th>Modell</th><th>ID</th></tr></thead><tbody>
<tr><td>Jev 1.13 Free</td><td>jev-1.13-free</td></tr>
<tr><td>Jev 1.13</td><td>jev-1.13</td></tr>
</tbody></table>
<h2 id="preise">Preise</h2>
<table><thead><tr><th>Modell</th><th>Input</th><th>Output</th></tr></thead><tbody>
<tr><td>Jev 1.13 Free</td><td>Kostenlos</td><td>Kostenlos</td></tr>
<tr><td>Jev 1.13</td><td>$0.042</td><td>Kostenlos</td></tr>
</tbody></table>
</body></html>`;
  assert.deepEqual(extractFreeModelsFromDocs(html), ["jev-1.13-free"]);
});

test("extractFreeModelsFromDocs: findet die Pricing-Tabelle im Wrapper-div (docs-table-scroll)", () => {
  const html = `<!DOCTYPE html><html><body>
<h2 id="endpoints">Endpoints</h2>
<p>Text dazwischen.</p>
<div class="docs-table-scroll" role="region"><table><thead><tr><th>Model</th><th>Model ID</th></tr></thead><tbody>
<tr><td>A Free</td><td>a-free</td></tr>
</tbody></table></div>
<h2 id="pricing">Pricing</h2>
<div class="docs-table-scroll" role="region"><table><thead><tr><th>Model</th><th>Input</th></tr></thead><tbody>
<tr><td>A Free</td><td>Free</td></tr>
</tbody></table></div>
</body></html>`;
  assert.deepEqual(extractFreeModelsFromDocs(html), ["a-free"]);
});

test("parseZenFreeModelPrivacy: klassifiziert die englische Free-Liste (ZDR, Training, „keine Aussage“)", () => {
  const $ = cheerio.load(zenFixture);
  const idsByName = parseZenEndpointIds(zenFixture);
  const privacy = parseZenFreeModelPrivacy($, idsByName);
  assert.deepEqual(privacy.get("space-bunny-free"), { training: false, retentionDays: true, validUntil: null });
  assert.deepEqual(privacy.get("longcat-2.5-preview-free"), { training: false, retentionDays: true, validUntil: null });
  assert.deepEqual(privacy.get("step-5-preview-free"), { training: false, retentionDays: true, validUntil: null });
  assert.deepEqual(privacy.get("big-pickle"), { training: true, validUntil: null });
  assert.deepEqual(privacy.get("exo-free"), { training: true, validUntil: null });
  // Jev 1.13 Free: reine Verfügbarkeits-Aussage ohne Datenschutz → kein Eintrag.
  assert.equal(privacy.has("jev-1.13-free"), false);
  assert.equal(privacy.size, 12);
});

test("parseZenFreeModelPrivacy: klassifiziert deutsche Liste als Fallback (ZDR, Training, „keine Aussage“)", () => {
  const html = `<!DOCTYPE html><html><body>
<h2 id="preise">Preise</h2>
<p>Die kostenlosen Modelle:</p>
<ul>
<li>Space Bunny Free ist für begrenzte Zeit kostenlos. Der Anbieter befolgt eine Zero-Retention-Richtlinie und verwendet deine Daten nicht zum Trainieren von Modellen.</li>
<li>Big Pickle ist ein Stealth-Modell. Das Team nutzt diese Zeit, um Feedback zu sammeln und das Modell zu verbessern.</li>
<li>Jev 1.13 Free ist für begrenzte Zeit auf OpenCode verfügbar.</li>
<li>Unbekannt Free ist für begrenzte Zeit verfügbar — nicht in der Endpunkte-Tabelle.</li>
</ul>
</body></html>`;
  const $ = cheerio.load(html);
  const idsByName = new Map([
    ["spacebunnyfree", "space-bunny-free"],
    ["bigpickle", "big-pickle"],
    ["jev1.13free", "jev-1.13-free"],
  ]);
  const privacy = parseZenFreeModelPrivacy($, idsByName);
  assert.deepEqual(privacy.get("space-bunny-free"), { training: false, retentionDays: true, validUntil: null });
  assert.deepEqual(privacy.get("big-pickle"), { training: true, validUntil: null });
  assert.equal(privacy.has("jev-1.13-free"), false);
  assert.equal(privacy.size, 2);
});

test("parseZenFreeModelPrivacy: fehlende Liste → leere Map (kein Fehler)", () => {
  const $ = cheerio.load("<p>Die kostenlosen Modelle:</p><p>kein Listen-Element</p>");
  const privacy = parseZenFreeModelPrivacy($, new Map());
  assert.equal(privacy.size, 0);
});

test("parseZenFreeModelPrivacy: erkennt deutsche Trainings-Varianten (Verbesserung/Training, Kompatibilität)", () => {
  const html = `<p>Die kostenlosen Modelle:</p><ul>
<li>A Free ist verfügbar. Der Anbieter verwendet Daten zur Verbesserung des Modells.</li>
<li>B Free ist verfügbar. Die Daten werden zum Trainieren verwendet.</li>
</ul>`;
  const idsByName = new Map([
    ["afree", "a-free"],
    ["bfree", "b-free"],
  ]);
  const privacy = parseZenFreeModelPrivacy(cheerio.load(html), idsByName);
  assert.deepEqual(privacy.get("a-free"), { training: true, validUntil: null });
  assert.deepEqual(privacy.get("b-free"), { training: true, validUntil: null });
});

test("mergeFreeModels: übernimmt availableFrom und setzt für neue Modelle das Datum", () => {
  const merged = mergeFreeModels(
    [{ id: "a-free", availableFrom: "2026-08-01" }],
    ["a-free", "big-pickle"],
    "2026-08-05"
  );
  assert.deepEqual(merged, [
    { id: "a-free", availableFrom: "2026-08-01" },
    { id: "big-pickle", availableFrom: "2026-08-05" },
  ]);
});

test("enrichFreeModels: befüllt provider aus dem models.dev-id-Prefix", () => {
  const free = [{ id: "some-model", availableFrom: "2026-08-05" }];
  const metadataModels = {
    "opencode/some-model": {
      id: "opencode/some-model",
      name: "Some Model",
      modalities: { input: ["text"], output: ["text"] },
    },
  };
  const enriched = enrichFreeModels(free, {}, metadataModels);
  assert.equal(enriched[0].provider, "OpenCode");
});

test("enrichFreeModels: reichert Zen-Modelle über die opencode-ID an", () => {
  const free = [{ id: "mimo-v2.5-free", availableFrom: "2026-08-05" }];
  const opencodeModels = {
    "mimo-v2.5-free": {
      id: "mimo-v2.5-free",
      name: "MiMo V2.5 Free",
      modalities: { input: ["text", "image", "audio", "video"], output: ["text"] },
    },
  };
  const enriched = enrichFreeModels(free, opencodeModels, {});
  assert.deepEqual(enriched[0].capabilities, {
    input: ["text", "image", "audio", "video"],
    output: ["text"],
    reasoning: false,
    toolCall: false,
  });
});

test("enrichFreeModels: Provider-Familie longcat → Hersteller Meituan", () => {
  const zenModels = {
    "longcat-2.5-preview-free": {
      id: "longcat-2.5-preview-free",
      name: "LongCat 2.5 Preview Free",
      family: "longcat",
      limit: { context: 1_000_000 },
      modalities: { input: ["text", "image"], output: ["text"] },
    },
  };
  const enriched = enrichFreeModels([{ id: "longcat-2.5-preview-free", availableFrom: "2026-09-26" }], zenModels, {});
  assert.equal(enriched[0].provider, "Meituan");
});

test("enrichFreeModels: setzt privacy (Modelltraining) für Zen-Modelle", () => {
  const enriched = enrichFreeModels([{ id: "big-pickle", availableFrom: "2026-08-05" }], {}, {});
  assert.deepEqual(enriched[0].privacy, { training: true, validUntil: null });
});

test("enrichFreeModels: geparste ZDR-Fußnote schlägt den Default", () => {
  const privacyById = new Map([["space-bunny-free", { training: false, retentionDays: true, validUntil: null }]]);
  const enriched = enrichFreeModels([{ id: "space-bunny-free", availableFrom: "2026-09-23" }], {}, {}, {}, privacyById);
  assert.deepEqual(enriched[0].privacy, { training: false, retentionDays: true, validUntil: null });
});

test("enrichFreeModels: FREE_MODEL_PRIVACY_OVERRIDES schlägt die geparste Map", () => {
  const privacyById = new Map([["big-pickle", { training: false, retentionDays: true, validUntil: null }]]);
  const enriched = enrichFreeModels(
    [
      { id: "big-pickle", availableFrom: "2026-08-05" },
      { id: "x-preview-f-free", availableFrom: "2026-08-20" },
    ],
    {},
    {},
    {},
    privacyById
  );
  assert.deepEqual(enriched[0].privacy, { training: false, retentionDays: true, validUntil: null });
  assert.deepEqual(enriched[1].privacy, { training: false, retentionDays: true, validUntil: null });
});

test("enrichFreeModels: ohne Map-Eintrag bleibt training:true (unbekannt)", () => {
  const privacyById = new Map([["other-free", { training: false, retentionDays: true, validUntil: null }]]);
  const enriched = enrichFreeModels([{ id: "big-pickle", availableFrom: "2026-08-05" }], {}, {}, {}, privacyById);
  assert.deepEqual(enriched[0].privacy, { training: true, validUntil: null });
});

test("enrichFreeModels: Stealth-IDs bekommen OpenCode Stealth", () => {
  const enriched = enrichFreeModels(
    [
      { id: "big-pickle", availableFrom: "2026-08-05" },
      { id: "union-alpha", availableFrom: "2026-09-16" },
      { id: "space-bunny-free", availableFrom: "2026-09-23" },
    ],
    {},
    {}
  );
  assert.equal(enriched[0].provider, "OpenCode Stealth");
  assert.equal(enriched[1].provider, "OpenCode Stealth");
  assert.equal(enriched[2].provider, "OpenCode Stealth");
});

test("enrichFreeModels: setzt fullId mit opencode-Prefix (Fallback ohne models.dev-Treffer)", () => {
  const enriched = enrichFreeModels([{ id: "does-not-exist-free", availableFrom: "2026-08-05" }], {}, {});
  assert.equal(enriched[0].fullId, "opencode/does-not-exist-free");
});

test("enrichFreeModels: fullId bevorzugt opencode-go vor opencode", () => {
  const free = [{ id: "union-alpha", availableFrom: "2026-09-16" }];
  const zenModels = { "union-alpha": { id: "union-alpha", name: "Union Alpha" } };
  const goModels = { "union-alpha": { id: "union-alpha", name: "Union Alpha" } };
  const enriched = enrichFreeModels(free, zenModels, {}, goModels);
  assert.equal(enriched[0].fullId, "opencode-go/union-alpha");
});

test("enrichFreeModels: lässt capabilities null bei unbekannter ID", () => {
  const enriched = enrichFreeModels([{ id: "does-not-exist-free", availableFrom: "2026-08-05" }], {}, {});
  assert.equal(enriched[0].capabilities, null);
});

// ---------------------------------------------------------------------------
// Datum
// ---------------------------------------------------------------------------

test("parseGermanDate: deutsches Datum → ISO, ungültige Eingaben → null", () => {
  assert.equal(parseGermanDate("31. August 2026"), "2026-08-31");
  assert.equal(parseGermanDate("5. Januar 2026"), "2026-01-05");
  assert.equal(parseGermanDate("3. Februar 2026."), "2026-02-03");
  assert.equal(parseGermanDate("31. Oktober 2026"), "2026-10-31");
  assert.equal(parseGermanDate("32. August 2026"), null);
  assert.equal(parseGermanDate("31. August"), null);
  assert.equal(parseGermanDate("31. Monat 2026"), null);
  assert.equal(parseGermanDate("gibtsnicht"), null);
  assert.equal(parseGermanDate(null), null);
});

test("parseEnglishDate: englisches Datum → ISO, ungültige Eingaben → null", () => {
  assert.equal(parseEnglishDate("October 31, 2026"), "2026-10-31");
  assert.equal(parseEnglishDate("January 5, 2026"), "2026-01-05");
  assert.equal(parseEnglishDate("August 23, 2026."), "2026-08-23");
  assert.equal(parseEnglishDate("October 32, 2026"), null);
  assert.equal(parseEnglishDate("October 2026"), null);
  assert.equal(parseEnglishDate("Oktober 31, 2026"), null);
  assert.equal(parseEnglishDate("gibtsnicht"), null);
  assert.equal(parseEnglishDate(null), null);
});

// ---------------------------------------------------------------------------
// Generierter Datensatz (data/latest.json): Plan-Dimension nur auf models[],
// freeModels bleiben plan-unabhängig.
// ---------------------------------------------------------------------------

// Keine festen Modell-Zahlen pinnen: der Katalog wächst und schrumpft an der
// Quelle, ein Pin machte CI bei jeder legitimen Änderung rot (2026-10-02: 10 →
// 11 Free-Modelle). Stattdessen Struktur-Invarianten; die Abdeckung gegen leere
// Kataloge steckt im Scrape (`assertNonEmptyCatalog`, `fetchZenFreeModels`).
test("data/latest.json: usage-Schlüssel == Plan-Ids, Free-Modelle ohne Plan-Feld", () => {
  const data = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "data", "latest.json"), "utf8"));
  const planIds = data.plans.map((p) => p.id);
  assert.ok(planIds.length > 0, "Planliste darf nicht leer sein");
  assert.equal(new Set(planIds).size, planIds.length, "Plan-IDs müssen eindeutig sein");
  assert.ok(data.models.length > 0, "Katalog darf nicht leer sein");
  const go = data.plans.find((plan) => plan.id === "go");
  const teams = data.plans.find((plan) => plan.id === "go-teams");
  if (teams) {
    assert.ok(go, "Go Teams SOLL credit derives from the Go credit");
    assert.equal(teams.creditsMonthly, go.creditsMonthly + 5, "Go Teams SOLL credit = Go credit + $5 model uplift");
  }
  for (const m of data.models) {
    assert.deepEqual(Object.keys(m.usage).slice().sort(), planIds.slice().sort(), `${m.name}: usage-Schlüssel`);
  }
  // Kein Pin auf die Anzahl: 0 kostenlose Modelle sind ein legitimer Quellstand
  // (und die Zen-Doku ist nicht immer erreichbar — dann zählt der Vorlauf).
  for (const f of data.freeModels) {
    for (const key of ["usage", "plan", "plans", "allowances"]) {
      assert.equal(key in f, false, `${f.id}: Free-Modell darf kein ${key}-Feld haben`);
    }
  }
  // Strikt quellenbindend: die OpenCode-Doku nennt keine Feiertage → kein
  // Kalender, keine Regel referenziert einen.
  assert.equal("holidayCalendars" in data, false, "data/latest.json darf holidayCalendars nicht schreiben");
  for (const [model, rule] of Object.entries(data.peakRules)) {
    assert.equal("holidays" in rule, false, `${model}: kein holidays ohne Quellenangabe`);
  }
  assert.doesNotThrow(() => validateSnapshot(data));
  assert.doesNotThrow(() => assertNonEmptyCatalog(data));
});

test("fetchZenFreeModels: nicht erreichbar OHNE Vorlauf → ScrapeError (kein stilles Null-Datum)", async () => {
  const broken = async () => {
    throw new Error("ECONNREFUSED");
  };
  // Ohne Vorlauf: „nicht lesbar" darf nicht wie „0 Gratis-Modelle" aussehen.
  await assert.rejects(
    () => fetchZenFreeModelsForTest([], broken),
    (err) => err instanceof ScrapeError && /nicht erreichbar/.test(err.message)
  );
  // Mit Vorlauf: der bekannte Stand wird unverändert zurückgegeben und in
  // `main()` von `mergeFreeModels` auf IDs gemappt — der Lauf läuft weiter.
  const kept = await fetchZenFreeModelsForTest([{ id: "big-pickle", availableFrom: "2026-08-05" }], broken);
  assert.deepEqual(kept.ids, [{ id: "big-pickle", availableFrom: "2026-08-05" }]);
});

test("fetchZenFreeModels: erreichbar, aber 0 Gratis-Modelle → gültiger Quellstand, kein Fehler", async () => {
  // Eine Doku, die keine gratis Zeilen mehr führt, ist ein legitimer Zustand.
  const noFree = async () => ({
    ok: true,
    status: 200,
    text: async () => "<html><body><h2>Endpunkte</h2><table><tbody></tbody></table><h2>Preise</h2><table><tbody><tr><td>Grok 4.7</td><td>$2.00</td></tr></tbody></table></body></html>",
  });
  const res = await fetchZenFreeModelsForTest([{ id: "big-pickle" }], noFree);
  assert.deepEqual(res.ids, [], "keine gratis Zeilen in der Quelle → leere Liste, kein Abbruch");
});

test("assertNonEmptyCatalog: leere Preis-Kataloge → ScrapeError (stiller Parser-Ausfall)", () => {
  const full = { plans: [{ id: "go" }], models: [{ name: "X" }] };
  assert.doesNotThrow(() => assertNonEmptyCatalog(full));
  for (const key of ["plans", "models"]) {
    for (const bad of [[], null, undefined]) {
      assert.throws(
        () => assertNonEmptyCatalog({ ...full, [key]: bad }),
        (err) => err instanceof ScrapeError && /Doku umgebaut/.test(err.message),
        `${key}=${JSON.stringify(bad)} muss ScrapeError werfen`
      );
    }
  }
  // `freeModels` ist bewusst NICHT Teil der Invariante: 0 kostenlose Zen-Modelle
  // sind ein legitimer Quellstand und dürfen den Lauf nicht abbrechen.
  assert.doesNotThrow(() => assertNonEmptyCatalog({ ...full, freeModels: [] }));
});

// ---------------------------------------------------------------------------
// JSON-API-Migration (Issue #19): Modelle/Preise/Nutzung/Peak aus
// https://opencode.ai/inference/go/v1/models, Pläne+Datenenschutz aus der Doku.
// ---------------------------------------------------------------------------

const apiFixture = JSON.parse(
  readFileSync(join(dirname(fileURLToPath(import.meta.url)), "fixtures", "go-models.json"), "utf8")
);
const apiPlans = [{ id: "go" }, { id: "go-plus" }, { id: "go-teams" }];
const API_TODAY = "2026-11-17";
const usableApiFixture = {
  ...apiFixture,
  data: apiFixture.data.filter((e) => e.name !== "Broken Model"),
};
const buildFixture = (api = usableApiFixture, today = API_TODAY) => buildModelsFromApi(api, apiPlans, today);

test("buildModelsFromApi: Basismodell — Preise, kürzester Cached-Write-TTL, Usage, pattern, training", () => {
  const { models, trainingByNorm } = buildFixture();
  const m = models.find((x) => x.name === "Plain Model");
  assert.equal(m.tier, null);
  assert.equal(m.input, 1);
  assert.equal(m.output, 3);
  assert.equal(m.cachedRead, 0.1);
  assert.equal(m.cachedWrite, 0.25); // TTL-Map: 30m ist kürzer als 12h
  assert.deepEqual(m.usage, { go: 15, "go-plus": 60, "go-teams": 20 });
  assert.deepEqual(m.pattern, { input: 800, cachedRead: 50000, output: 162 });
  assert.equal(m.capabilities, null);
  assert.equal(trainingByNorm.get("plainmodel"), false);
});

test("buildModelsFromApi: type wird auf alle Tier-Varianten propagiert (decision/embedding)", () => {
  const api = JSON.parse(JSON.stringify(usableApiFixture));
  api.data.find((e) => e.name === "Context Model").type = "decision";
  api.data.find((e) => e.name === "Plain Model").type = "embedding";
  const { models } = buildFixture(api);
  const tiers = models.filter((m) => m.name === "Context Model");
  assert.equal(tiers.length, 2);
  for (const tier of tiers) assert.equal(tier.type, "decision", `${tier.tier}: type decision`);
  assert.equal(models.find((m) => m.name === "Plain Model").type, "embedding");
});

test("buildModelsFromApi: fehlender/leerer type → chat (Default)", () => {
  const api = JSON.parse(JSON.stringify(usableApiFixture));
  const plain = api.data.find((e) => e.name === "Plain Model");
  delete plain.type;
  const context = api.data.find((e) => e.name === "Context Model");
  context.type = "";
  const { models } = buildFixture(api);
  assert.equal(models.find((m) => m.name === "Plain Model").type, "chat");
  for (const tier of models.filter((m) => m.name === "Context Model")) {
    assert.equal(tier.type, "chat", `${tier.tier}: leerer type → chat`);
  }
});

test("buildModelsFromApi: Kontext-Override → zwei Stufen mit korrekten Preisen", () => {
  const { models } = buildFixture();
  const tiers = models.filter((m) => m.name === "Context Model");
  assert.deepEqual(tiers.map((m) => m.tier), ["≤ 200K tokens", "> 200K tokens"]);
  assert.deepEqual([tiers[0].input, tiers[0].output, tiers[0].cachedRead, tiers[0].cachedWrite], [2, 6, 0.2, null]);
  assert.deepEqual([tiers[1].input, tiers[1].output, tiers[1].cachedRead, tiers[1].cachedWrite], [4, 12, 0.4, null]);
  for (const tier of tiers) {
    assert.deepEqual(tier.usage, { go: 60, "go-plus": 180, "go-teams": 65 });
  }
});

test("buildModelsFromApi: nur Input-Override → Output bleibt Basis (Decision-Modell)", () => {
  // Live-Fall: unveränderter Output-Preis (0), nur der Input steigt ab einer Schwelle.
  const inputOnly = JSON.parse(JSON.stringify(usableApiFixture));
  const entry = inputOnly.data.find((e) => e.name === "Plain Model");
  entry.cost.text.input.price = 0.1;
  entry.cost.text.input.cache = { read: 0.01, write: { "30m": 0.25, "12h": 0.5 } };
  entry.cost.text.output.price = 0;
  entry.cost.text.input.overrides = [
    {
      when: { context: { gt: 272000 } },
      price: 0.2,
      cache: { read: 0.02, write: { "30m": 0.25, "12h": 0.5 } },
    },
  ];
  const { models } = buildFixture({ object: "list", data: [entry] });
  const tiers = models.filter((m) => m.name === "Plain Model");
  assert.deepEqual(tiers.map((m) => m.tier), ["≤ 272K tokens", "> 272K tokens"]);
  assert.deepEqual([tiers[0].input, tiers[0].output, tiers[0].cachedRead, tiers[0].cachedWrite], [0.1, 0, 0.01, 0.25]);
  assert.deepEqual([tiers[1].input, tiers[1].output, tiers[1].cachedRead, tiers[1].cachedWrite], [0.2, 0, 0.02, 0.25]);
  for (const tier of tiers) {
    assert.deepEqual(tier.usage, { go: 15, "go-plus": 60, "go-teams": 20 });
  }
});

test("buildModelsFromApi: nur Output-Override → Input/Cached bleiben Basis", () => {
  const outputOnly = JSON.parse(JSON.stringify(usableApiFixture));
  const entry = outputOnly.data.find((e) => e.name === "Plain Model");
  entry.cost.text.output.overrides = [{ when: { context: { gt: 200000 } }, price: 6 }];
  const { models } = buildFixture({ object: "list", data: [entry] });
  const tiers = models.filter((m) => m.name === "Plain Model");
  assert.deepEqual(tiers.map((m) => m.tier), ["≤ 200K tokens", "> 200K tokens"]);
  assert.deepEqual([tiers[0].input, tiers[0].output, tiers[0].cachedRead, tiers[0].cachedWrite], [1, 3, 0.1, 0.25]);
  assert.deepEqual([tiers[1].input, tiers[1].output, tiers[1].cachedRead, tiers[1].cachedWrite], [1, 6, 0.1, 0.25]);
});

test("buildModelsFromApi: zwei Overrides auf einer Seite → ScrapeError", () => {
  const two = JSON.parse(JSON.stringify(usableApiFixture));
  const entry = two.data.find((e) => e.name === "Context Model");
  entry.cost.text.input.overrides.push({ ...entry.cost.text.input.overrides[0] });
  assert.throws(
    () => buildFixture({ object: "list", data: [entry] }),
    (err) => err instanceof ScrapeError && /höchstens ein Input-\/Output-Override/.test(err.message)
  );
});

test("buildModelsFromApi: beide Overrides mit unterschiedlicher Schwelle → ScrapeError", () => {
  const mismatch = JSON.parse(JSON.stringify(usableApiFixture));
  const entry = mismatch.data.find((e) => e.name === "Context Model");
  entry.cost.text.output.overrides[0].when.context.gt = 300000;
  assert.throws(
    () => buildFixture({ object: "list", data: [entry] }),
    (err) => err instanceof ScrapeError && /Kontext-Schwelle/.test(err.message)
  );
});

test("buildModelsFromApi: Peak → Off-Peak/Peak-Zeilen und UTC-peakRules", () => {
  const { models, peakRules } = buildFixture();
  const rows = models.filter((m) => m.name === "DeepSeek V4.1 Flash"); // Alias aus 1017
  assert.deepEqual(rows.map((m) => m.tier), ["Off-Peak", "Peak"]);
  assert.deepEqual([rows[0].input, rows[0].output, rows[0].cachedRead], [0.15, 0.6, 0.003]);
  assert.deepEqual([rows[1].input, rows[1].output, rows[1].cachedRead], [0.3, 1.2, 0.006]);
  assert.deepEqual(peakRules["deepseekv4.1flash"], {
    timezone: "UTC",
    peak: { days: [1, 2, 3, 4, 5], windowsUtc: [[1, 4], [6, 10]] },
    offPeak: { days: [6, 7], allDay: true },
  });
});

test("buildModelsFromApi: Datum-Aktion in der Zukunft → '50% off', Basischpreise bleiben", () => {
  const { models } = buildFixture(usableApiFixture, "2026-11-17");
  const m = models.find((x) => x.name === "Gemini 4 Argon");
  assert.equal(m.tier, "50% off");
  assert.deepEqual([m.input, m.output, m.cachedRead, m.cachedWrite], [2, 10, 0.1, null]);
});

test("buildModelsFromApi: Datum-Aktion in der Vergangenheit → Faktor angewendet, tier null", () => {
  const { models } = buildFixture(usableApiFixture, "2026-12-01");
  const m = models.find((x) => x.name === "Gemini 4 Argon");
  assert.equal(m.tier, null);
  assert.deepEqual([m.input, m.output, m.cachedRead, m.cachedWrite], [4, 20, 0.2, null]);
});

test("buildModelsFromApi: Gratismodell → Preise 0, Usage null, pattern null", () => {
  const { models } = buildFixture();
  const m = models.find((x) => x.name === "Beam Free");
  assert.deepEqual([m.input, m.output, m.cachedRead, m.cachedWrite], [0, 0, 0, 0]);
  assert.deepEqual(m.usage, { go: null, "go-plus": null, "go-teams": null });
  assert.equal(m.pattern, null);
});

test("buildModelsFromApi: monthly_usage ohne Plan-Schlüssel → ScrapeError", () => {
  const onlyBroken = { ...apiFixture, data: apiFixture.data.filter((e) => e.name === "Broken Model") };
  assert.throws(
    () => buildFixture(onlyBroken),
    (err) => err instanceof ScrapeError && /monthly_usage.*go-plus/.test(err.message)
  );
});

test("buildModelsFromApi: ungültiger Payload (kein list / leere data) → ScrapeError", () => {
  assert.throws(() => buildFixture({ object: "list", data: [] }), ScrapeError);
  assert.throws(() => buildFixture({ object: "other", data: apiFixture.data }), ScrapeError);
  assert.throws(() => buildFixture(null), ScrapeError);
});

test("buildModelsFromApi: unbekannte Multiplikator-Bedingung → ScrapeError (fail-closed)", () => {
  const unknown = JSON.parse(JSON.stringify(usableApiFixture));
  const entry = unknown.data.find((e) => e.name === "Plain Model");
  entry.cost.multipliers = [{ when: { region: { in: ["eu"] } }, factor: 3 }];
  assert.throws(
    () => buildFixture(unknown),
    (err) => err instanceof ScrapeError && /unbekannte Multiplikator/.test(err.message)
  );
});

test("fetchGoModels: API-URL + User-Agent, Fehler → ScrapeError", async () => {
  let calledUrl = null;
  let calledHeaders = null;
  const ok = async (url, init) => {
    calledUrl = url;
    calledHeaders = init.headers;
    return { ok: true, json: async () => apiFixture };
  };
  const api = await fetchGoModels(ok);
  assert.equal(calledUrl, "https://opencode.ai/inference/go/v1/models");
  assert.match(calledHeaders["User-Agent"], /^ocgo-price-tracker\//);
  assert.equal(api.object, "list");
  await assert.rejects(() => fetchGoModels(async () => ({ ok: false, status: 503 })), ScrapeError);
  await assert.rejects(
    () => fetchGoModels(async () => ({ ok: true, json: async () => { throw new Error("bad json"); } })),
    ScrapeError
  );
});

test("parsePlans: 3 Pläne aus Inline-HTML → Guthaben 60/240/65", () => {
  const html = `<html><body><main>${tableHtml(
    ["Plan", "Price", "Included usage"],
    [
      ["Go", "$10/month", "x"],
      ["Go Plus", "$40/month", "x"],
      ["Go Teams", "$20/member/month", "x"],
    ]
  )}</main></body></html>`;
  const plans = parsePlans(html);
  assert.deepEqual(
    plans.map((p) => [p.id, p.priceMonthly, p.creditsMonthly]),
    [
      ["go", 10, 60],
      ["go-plus", 40, 240],
      ["go-teams", 20, 65],
    ]
  );
  for (const p of plans) assert.equal(p.sourceUrl, "https://opencode.ai/v2/docs/console/go/");
});

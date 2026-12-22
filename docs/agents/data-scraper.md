# OCGO Price Tracker — Datenmodell, Scraper, Changelog (Details)

Nur lesen, wenn du `scripts/scrape.mjs`, `data/latest.json`, Changelog-/Release-
Mechanik, Capabilities/Privacy oder Peak-Daten änderst. Die verbindlichen
Kurzregeln stehen in `AGENTS.md`.

## Datenmodell (`data/latest.json`)

```json
{
  "fetchedAt": "2026-12-14T17:00:37.909Z",
  "sourceUrl": "https://opencode.ai/v2/docs/console/go/",
  "modelsSourceUrl": "https://opencode.ai/inference/go/v1/models",
  "freeModelsSourceUrl": "https://opencode.ai/v2/docs/console/models/",
  "capabilitiesSourceUrl": "https://models.dev",
  "sourceLang": "en",
  "plans": [
    { "id": "go", "name": "Go", "priceMonthly": 10, "creditsMonthly": 60, "sourceUrl": "https://opencode.ai/v2/docs/console/go/" },
    { "id": "go-plus", "name": "Go Plus", "priceMonthly": 40, "creditsMonthly": 240, "sourceUrl": "https://opencode.ai/v2/docs/console/go/" },
    { "id": "go-teams", "name": "Go Teams", "priceMonthly": 20, "creditsMonthly": 65, "sourceUrl": "https://opencode.ai/v2/docs/console/go/" }
  ],
  "peakRules": {
    "deepseekv4.1flash1214": {
      "timezone": "UTC",
      "peak": { "days": [1, 2, 3, 4, 5], "windowsUtc": [[1, 4], [6, 10]] },
      "offPeak": { "days": [6, 7], "allDay": true }
    }
  },
  "freeModels": [],
  "models": [
    {
      "name": "Example Model",
      "tier": null,
      "type": "chat",
      "input": 2.0,
      "output": 6.0,
      "cachedRead": 0.3,
      "cachedWrite": null,
      "usage": { "go": 15, "go-plus": 120, "go-teams": 65 },
      "pattern": { "input": 800, "cachedRead": 50000, "output": 162 },
      "capabilities": null,
      "contextWindow": 1048576,
      "provider": "Example provider",
      "privacy": { "training": false, "retentionDays": 30, "validUntil": null }
    },
    {
      "name": "Example Free Go Model",
      "tier": null,
      "input": 0,
      "output": 0,
      "cachedRead": 0,
      "cachedWrite": 0,
      "usage": { "go": null, "go-plus": null, "go-teams": null },
      "pattern": null,
      "capabilities": null,
      "contextWindow": null,
      "provider": null,
      "privacy": null
    }
  ]
}
```

- Das Beispiel zeigt drei aktuelle Plan-IDs; die tatsächliche Anzahl kann sich
  ändern. `usage` im Snapshot ist immer eine **Plan-Map** `PlanId → Nutzung in $`
  mit exakt den IDs aus `plans[]`. Fehlt `go.monthly_usage` in der API oder ist
  es null, wird für jeden Plan `usage: null` ausgegeben (= unbegrenzt). Bei
  vorhandener API-Map muss jeder bekannte Plan-Key vorkommen (sonst
  `ScrapeError`); zusätzliche API-Keys werden ignoriert.
- `plans[]` = die Abonnemente aus der Plan-Tabelle; `id` = Tab-Label normalisiert
  (lowercase, Whitespace → `-`: „Go Plus“ → `go-plus`). `priceMonthly` = Abo-Preis.
  `creditsMonthly` = **monatliches SOLL-Guthaben des Plans und damit der
  100 %-Bezugspunkt der Nutzungsfarben**: Go/Go Plus = 6 × Monatspreis (60/240,
  Go Plus also 4× Go), Go Teams ($20/Mitglied/Monat) = Go-Guthaben + einmalig $5
  = 65. Die Quelle nennt für Go Teams nur Go-Limits + $5 je Modell; das
  SOLL-Guthaben ist die **Vergleichsbasis der Anzeige**, keine
  Quellenbehauptung und der einmalige $5-Wert wird nicht mit der Modellanzahl
  multipliziert. Unbekannte Pläne bleiben `null` (dann `unknown` statt Farbe).
  Es gibt **kein** separates Referenzfeld (`usageColorReferenceMonthly` wurde
  entfernt) — `creditsMonthly` ist die einzige Wahrheit für Farbe, „volles
  Guthaben“ und Tooltip.
- `peakRules`: Modell-Normalform (`normalizeName`) →
  `{ timezone, effectiveFrom?, peak: { days, windowsUtc }, offPeak: { days, allDay: true }, holidays? }`.
  `days` = ISO-Wochentage (**1 = Montag … 7 = Sonntag**); `windowsUtc` =
  UTC-Stundenfenster `[start,end]` (0 ≤ start < end ≤ 24, aufsteigend, nicht
  überlappend, ≥ 1) — gelten an `peak.days`. `offPeak.days` = Komplement von
  `peak.days` (dort ganztägig Off-Peak). `timezone` = IANA-Zone, **in der der
  Wochentag bewertet wird** (DeepSeek: `UTC`, weil die API `utc_days` liefert).
  `effectiveFrom` (ISO mit Offset, optional) nur, wenn die Quelle ein effektives
  Datum nennt. `holidays` (`{ policy: "off-peak", calendar }`, optional) nur,
  wenn die Quelle Feiertage nennt — **strikt quellenbindend, keine Overrides**.
  Live-Quelle ist `cost.multipliers` der Go-Modell-API; der Doku-Notizen-Parser
  bleibt Legacy.
- `holidayCalendars` (Top-Level, **optional**): Kalender-Schlüssel (z. B.
  `china`) → `{ dates: ["YYYY-MM-DD", …] (aufsteigend, lokale Kalendertage der
  Regel-Zone), coveredThrough: "YYYY-MM-DD" }`. Bleibt optional im Typ/zod-Schema;
  `src/config/peakPricing.ts` liest es optional. **Nicht befüllt**, solange die
  Quelle keine Feiertage nennt.
- **zod-Invarianten der Peak-Regeln:** `peak.days`/`offPeak.days` nicht leer,
  keine Duplikate, disjunkt, zusammen {1..7}; `timezone` gültiger IANA-Name;
  `holidays.calendar` **muss** in `holidayCalendars` stehen; `dates` streng
  aufsteigend und ≤ `coveredThrough`. Verstoß → CI rot.
- **Auswertung** liegt **einmal** in `src/config/peakPricing.ts`
  (`isPeakAt`/`nextTransition`), nicht in den Komponenten: Feiertag (in
  `rule.timezone`) → Off-Peak; sonst Peak, wenn Wochentag ∈ `peak.days` UND
  UTC-Stunde ∈ Fenster; sonst Off-Peak. Vor `effectiveFrom` kein Peak. Kein
  调休/`isWorkday` (ein 调休-Samstag bleibt Off-Peak).
- **Keine vorberechneten Effektivpreise:** plan-abhängige Werte werden **nicht**
  im Datensatz geführt (kein `models[].multiplier`/`effective*`, kein Top-Level
  `monthlyCredit`/`monthlyCost`). Die Rechnung liegt **einmal** in der UI
  (`src/weighted.ts`: `usageOf`/`multiplierOf`/`fieldPrice`).
- **Unbegrenzte Nutzung** (`usage`): fehlt `go.monthly_usage` oder ist es null,
  wird `usage` für alle Pläne null; auch eine vorhandene Plan-Map mit
  ausschließlich null-Werten bedeutet unbegrenzt. Das sagt **nicht** aus, dass
  Tokenpreise null/0 sind. Nur bei einer solchen unbegrenzten Zeile werden
  fehlende/null Preisfelder mit 0 ergänzt; vorhandene Preise bleiben erhalten.
- **`pattern`** ist unabhängig von `usage`: `isPricedRow` verlangt es, wenn
  `input`, `output` oder `cachedRead` einen positiven Preis hat; sonst bleibt
  `pattern` null. Kosten pro Anfrage = Muster × Modellpreis
  (Input: 5% Input-Preis + 95% Cached-Write-Preis, Cached: Cached Read,
  Output: Output). Die Go-Modell-API dokumentiert keine Muster; daher bekommen
  **alle** so erkannten Preiszeilen das **Default-Muster**
  `DEFAULT_PATTERN = 800/50.000/162` (derselbe Messwert wie
  `AVERAGE_MESSAGE_PATTERN` in `ai-10-usd`). `parsePatterns`/`PATTERN_FALLBACKS`
  bleiben als Legacy-Parser für die HTML-Fixture-Tests; das zod-Gate bleibt
  Backstop.
- `capabilities` = Fähigkeiten aus models.dev (via `@opencode-ai/models`):
  `input`/`output`-Modalitäten (`text`, `audio`, `image`, `video`, `pdf`),
  `reasoning`, `toolCall`. `null` = kein models.dev-Eintrag. **Nur Fähigkeiten
  — die Preise bleiben aus dem Go-Scrape (models.dev-Preise werden ignoriert).**
- `privacy` = Datenschutz-Info aus der API (`go.training`) und der Doku-Tabelle
  (`Model | Data retention`): `training` (bool, `true` = Daten fürs
  Modelltraining), `retentionDays` (**`true`** = ZDR/0 Tage, **`false`** = kein
  ZDR (Daten werden aufbewahrt, Dauer unbekannt), **`number`** = N Tage,
  **fehlend/`undefined`** = unbekannt/„–“), `validUntil` (ISO-Datum = Ablauf der
  ZDR-Vereinbarung), `fallback` (optional `true` = Angabe aus derselben
  Modellfamilie via `PRIVACY_FALLBACKS`). `null` = keine Angabe. **Kostenlose
  Console-Modelle** beziehen ihre Angabe aus der Fußnoten-Liste „Free models“
  (`h3#free-models`) auf `/v2/docs/console/models/`
  (`parseZenFreeModelPrivacy` in `enrichFreeModels`): ZDR-Modelle
  („zero-retention policy“ + „does not use … for model training“) →
  `training: false, retentionDays: true`, Feedback-Modelle
  (`feedback`/`improve the model`) → `training: true`; die Go-Datenschutz-Tabelle
  ist für Free-Modelle **nicht** maßgeblich. `training: true` ist der Fallback
  für Modelle ganz ohne Datenschutz-Aussage; manuelle
  `FREE_MODEL_PRIVACY_OVERRIDES` haben Vorrang.
- `type` = Modell-Typ aus der Go-API (`"chat"` | `"decision"` | `"embedding"`);
  das Schema ist bewusst optional, ältere Snapshots ohne Feld werden wie
  `"chat"` behandelt. Die UI rendert `decision`/`embedding` in eigenen
  Untertabellen der Preise-Sektion. Kein Changelog-Event — reine
  Klassifizierung wie `id`/`contextWindow`/`provider`.
- Quellen: `modelsSourceUrl` = `https://opencode.ai/inference/go/v1/models`
  (Modelle, Preise, Nutzung, Peak); `capabilitiesSourceUrl` =
  `https://models.dev` (Fähigkeiten).
- `cachedWrite: null` (= `-` in der Doku) bedeutet: Cached-Write-Preis =
  **Input-Preis** (1:1, keine Schätzung). Er fließt als Cached-Write-Preis in
  die 5/95-Heuristik von `requestCost` ein; in der Tabelle steht weiterhin `-`
  (die Heuristik ist nur im Footer dokumentiert).
- `freeModels` = kostenlose Console-Modelle aus der Models-Doku
  (`https://opencode.ai/v2/docs/console/models/`; die „Endpoints“-Tabelle liefert
  die Model-IDs, die „Pricing“-Tabelle markiert die gratis Zeilen via
  `extractFreeModelsFromDocs`, `privacy` aus der Fußnoten-Liste „Free models“
  via `parseZenFreeModelPrivacy`); `availableFrom` = erstes Beobachtungsdatum
  (bleibt über Läufe erhalten). `fullId` = volle Kopier-ID (`opencode/<id>` bzw.
  `opencode-go/…`, via `resolveOpencodeId`); `id` bleibt stabiler Schlüssel
  (Merge, Changelog, Zen-Endpunkte).
- **`freeModels` sind plan-unabhängig:** kein `usage`, kein `plan`
  (zod-Invariante: `FreeModelSchema` bekommt kein solches Feld). Die
  `usage`-Map gilt ausschließlich für die Go-Katalogzeilen in `models[]`. Die UI
  filtert Free- und Datenschutz-Tabelle **nie** nach Plan;
  `free_added`/`free_removed` sind ebenfalls plan-unabhängig. Davon zu
  unterscheiden sind kostenlose Zeilen innerhalb `models[]`: ihre `usage`-Map
  enthält für **jeden** aktuellen Plan-Key `null` (unbegrenzt); Anzahl und Namen
  solcher Zeilen sind nicht festgeschrieben.
- `data/history.json` = `{ "snapshots": [ … ] }` (Chronologie, append, nur bei
  Änderungen)
- `CHANGELOG.json` = `{ "entries": [{ "date", "changes": [ … ] }] }`; wird
  **minified** (`JSON.stringify`, eine Zeile) geschrieben — nie hübsch
  formatiert, damit Git-Diffs minimal bleiben. Events (zod via
  `validateChangelog`):
  - `text` (mit `lang` = `{ de, en }`-Übersetzungen, z. B.
    `{ de: "Initialversion", en: "Initial version" }`; keine freien Texte)
  - `model_added` (mit `pricing` = `{ input, output, cachedRead, cachedWrite, usage }`,
    die Go-Tabellen-Zeile)
  - `model_removed` (mit `days` = verfügbare Tage, `firstSeen` aus
    `history.json`-Chronologie)
  - `price_changed` (mit `from`/`to` = komplette Pricing-Zeile und `fields` =
    geänderte Preisfelder `["input","output","cachedRead","cachedWrite"]`; die
    UI stellt die Felder in **beiden** Zeilen fett dar)
  - `usage_changed` (**plan-aware**): `{ model, plans: [{ plan, from, to }] }` —
    **ein Event pro Modell**, im `plans`-Array nur die Pläne mit tatsächlich
    geänderter Nutzung (leeres Array → kein Event). Nur diese Form ist gültig
    (kein Skalar-Legacy); `pricingOf` in `scripts/scrape.mjs` normalisiert einen
    skalaren `usage` aus einem alten Snapshot auf `{go: wert}` (reiner
    Lese-Schutz).
  - `plan_added` (mit `plan` = Plan-Id, `name`, `priceMonthly`,
    `creditsMonthly` nullable): **genau ein** Event, wenn ein Plan in `plans[]`
    neu auftaucht. Nutzungsänderungen für einen neu hinzugekommenen Plan werden
    im selben Lauf **unterdrückt**. Typisiert statt `text`, damit ein späteres
    `plan_removed` symmetrisch ergänzbar bliebe und der Plan maschinell
    filterbar ist.
  - `capabilities_changed` (mit `from`/`to` = capabilities-Objekt oder `null`)
  - `privacy_changed` (mit `from`/`to` = privacy-Objekt oder `null`; löst bei
    Änderung von `training`/`retentionDays`/`fallback` aus — **nicht** bei
    Erst-Befüllung `undefined`/`null` → Wert und **nicht** bei reiner
    `validUntil`-Änderung)
  - `free_added`/`free_removed` (mit `availableFrom`/`until`)
  - Preis- UND Nutzungsänderung → **zwei Events** (`price_changed` +
    `usage_changed`). **Keine** `baseline`/`pricing_changed`-Events. Einträge
    haben IMMER `changes.length > 0`; ohne Änderungen wird kein Eintrag angelegt,
    leere Einträge werden entfernt. **Jeder Run** schreibt bei Änderungen einen
    **eigenen** Eintrag (`id` = Run-Zeitstempel) — kein Day-Merge
    (`upsertChangelogJson` schreibt pro `id`, ersetzt idempotent).
- **Manuelle Korrekturen (Patches):** Von Hand ausgebesserte Zuordnungs-Fehler
  (z. B. `CAPABILITY_OVERRIDES`) erzeugen Scrape-Events; diese werden **manuell
  aus `CHANGELOG.json`/`src/data/changelog.json` entfernt** (der Patch ist eine
  Fehlerkorrektur, keine Quelländerung). Die Events-Mechanik bleibt generell
  aktiv, die Daten behalten die korrigierten Werte. Gleiches gilt für
  Schema-Migrationen. Faustregel: **es bleibt nur übrig, was sich an der Quelle
  geändert hat.**

## Scraper-Regeln (`scripts/scrape.mjs`)

- **Modelle, Preise, Nutzung und Peak-Regeln kommen aus der Go-Modell-API**
  (`GO_MODELS_URL = https://opencode.ai/inference/go/v1/models`, `fetchGoModels`):
  `data[]` mit `name`, `cost.text.{input.price,input.cache.read,input.cache.write,output.price}`,
  `cost.text.*.overrides` (Kontext-Stufen), `cost.multipliers` (Peak-/Datums-Aktionen),
  `go.monthly_usage` (`go`/`go-plus`/`go-teams`), `go.training`. Der Payload muss
  `{ object: "list", data: [...] }` sein; leer/ungültig → `ScrapeError`.
- **Tier-Zeilen aus der API:** ein Kontext-Override (`when.context.gt`) erzeugt
  zwei Zeilen `≤ <N>K tokens` (Basis) und `> <N>K tokens` (Override). Ein
  `utc_days`-Multiplikator erzeugt `Off-Peak`/`Peak` (Peak = Basis × `factor`)
  und die `peakRules` (UTC-Wochentage/-Fenster). Eine Datums-Aktion
  (`when.date.gte`) erzeugt vor dem Stichtag den Tier `<P>% off` (Basispreis =
  aktueller, rabattierter Preis) und ab dem Stichtag `factor × Basispreis` ohne
  Tier. **Asymmetrische Overrides:** maximal ein Input- und ein
  Output-Override; fehlt eine Seite (z. B. Decision-Modelle mit Output-Preis
  0), übernimmt die `> N K`-Zeile den Basispreis und die Basis-Cached-Werte
  dieser Seite. Bei beiden Overrides muss die Schwelle identisch sein; mehr als
  ein Override pro Seite oder mehrere Sonderregeln pro Modell → `ScrapeError`.
- **Cached Write & Nutzung:** `cache.write` ist eine Zahl oder eine TTL-Map
  (kürzester TTL `5m` < `30m` < `1h` < `12h` < `24h`; fehlt → `null`).
  `go.monthly_usage` ist die Plan-Map; `null`/fehlend → alle Pläne `null`
  (gratis); bei nicht-null muss jeder `plans[].id` enthalten sein, sonst
  `ScrapeError`.
- **Legacy-HTML-Parsing (nur Fixture-Tests):** `$1.40` → `1.4`,
  `Free`/`Kostenlos` → `0`, `-` → `null`, `Unlimited` → `null`; `Monthly limit`
  ist `$15`–`$80` (Go/Go Plus verschieden), `(… tokens)`-Suffix → `tier`.
- **Nutzungs-Boni:** Die API liefert den aktuellen Nutzungswert direkt in
  `go.monthly_usage`; `parseDocsUsageBonuses` bleibt als Legacy-Parser für die
  HTML-Fixture-Tests. Keine zweite Quelle — die Landingpage wird nicht gefetcht.
- **Pläne und Monatspreis kommen aus der Plan-Tabelle**
  (`Plan | Price | Included usage`, deutsche Aliase `abonnement`/`preis`
  bleiben): je Zeile ein Plan (Name → `id`, `$10/month` → `priceMonthly: 10`).
  `creditsMonthly` = **SOLL-Guthaben**: Go/Go Plus = 6 × Monatspreis (Go $10 →
  $60, Go Plus $40 → $240); Go Teams = Go-Guthaben + einmalig $5 (65, Herleitung
  in `creditsMonthlyForPlan`, ausdrücklich nicht $5 × Modellanzahl), alle anderen
  Pläne ohne belegte Regel `null`. Fehlende Plan-Tabelle oder unparsebarer
  Planpreis → `ScrapeError`.
- **Schreibweisen normalisieren (nie add/remove bei Umbenennung):**
  `canonicalModelName` (via `MODEL_NAME_ALIASES`, neue Varianten dort ergänzen;
  `canonicalFreeName` für Free-Anzeigenamen) mappt beim Parsen auf die kanonische
  Form; `computeDiff`/`computeCapabilityDiff`/`computePrivacyDiff` matchen
  zusätzlich auf normalisiertem Key (`normalizeName`: Kleinbuchstaben ohne
  Leerzeichen/Bindestrich), Events tragen die bisherige Schreibweise (stabil).
  `firstSeen` toleriert Legacy-Snapshot-Einträge (freie IDs als reine Strings).
- **Anfragemuster (Legacy-Parser, nur Fixture-Tests):** pro Modell extrahieren;
  Kurzschreibweisen (`GLM-5.3/5.2`, `Kimi K2.7/K2.6`) gegen die Modellnamen
  auflösen. Fehlende Muster über `PATTERN_FALLBACKS` (z. B. MiniMax M2.5 →
  M2.7) auffüllen; sonst greift für Zeilen mit Preisen das **Default-Muster**
  `DEFAULT_PATTERN = 800/50.000/162` (§Datenmodell). Die Notizen sind
  **englisch** (`Grok 4.7/4.6 — 390 input, 32,500 cached, 120 output tokens per
  request`; deutsche Form „Tokens pro Anfrage“ als Alias): Labels
  `Input|Eingabe`, `Cached|Cache`, `Output|Ausgabe`. Tausendertrennzeichen ist
  **Komma** (`32,500` → `32500`); `parsePatternNum` akzeptiert Komma und Punkt in
  3-Gruppen, ein echtes Dezimaltrennzeichen bleibt unterstützt. Ein
  Tausendertrennzeichen nie als Dezimal lesen — das ergäbe einen still falschen
  `pattern`-Wert.
- **zod-Validierung** (`validateSnapshot`): `pattern` ist erforderlich, wenn
  `isPricedRow` einen positiven `input`-, `output`- oder `cachedRead`-Preis
  findet — unabhängig von der Usage-Map. Ohne solchen Preis darf `pattern` null
  sein; ungültige Daten → `process.exit(1)` → CI rot.
  Zusätzlich: die `usage`-Schlüssel müssen **exakt** den `plans[].id`
  entsprechen (fehlend oder unbekannt → rot); `FreeModelSchema` ist **`.strict()`**
  (jedes `usage`/`plan`/`plans`/`allowances`-Feld dort → rot, die Zen-Modelle
  sind plan-unabhängig).
- **Abdeckungs-Invariante** (`assertNonEmptyCatalog`, aufgerufen in `main()`
  nach `enrichFreeModels`): leere `plans`/`models` → `ScrapeError` → CI rot.
  **Keine festen Zahlen pinnen** — der Katalog wächst und schrumpft an der
  Quelle. Der abgefangene Fehlerfall ist der stille Parser-Ausfall: eine
  umgebaute Doku liefert 0 Zeilen. `freeModels` ist hier **bewusst nicht**
  enthalten: 0 kostenlose Zen-Modelle sind ein legitimer Quellstand.
- **Zen-Fetch-Unterscheidung** (`fetchZenFreeModels`): Doku erreichbar und ohne
  Gratis-Modelle → gültiger Stand, weiter. Doku **nicht erreichbar** →
  bisheriger Vorlauf wird behalten (Warnung). Nicht erreichbar **und** Vorlauf
  leer → `ScrapeError`, weil sonst ein stilles Null-Datum entstünde, das wie
  eine leere Gratis-Liste aussieht. Diese Unterscheidung gehört **nicht** in
  `assertNonEmptyCatalog`.
- Zen-Free-Models via `https://opencode.ai/v2/docs/console/models/`
  (`extractFreeModelsFromDocs`: die „Endpoints“-Tabelle liefert die Model-IDs,
  die „Pricing“-Tabelle markiert die gratis Zeilen (Input = `Free`); Tabellen
  liegen teils in `div.docs-table-scroll`-Wrappern, die der Parser durchsucht).
  `parseZenFreeModelPrivacy` liest ZDR/Training aus der Fußnoten-Liste „Free
  models“ (`h3#free-models`), `availableFrom` aus dem vorherigen Lauf übernehmen
  (`mergeFreeModels`).
- Diff gegen das vorherige `latest.json`: Modell hinzugefügt (mit Pricing-Zeile),
  Modell entfernt (mit `days` aus `firstSeen`), Nutzung verbessert/verschlechtert
  → `usage_changed`, Preisänderungen (Float-Toleranz 1e-9) → `price_changed` mit
  `fields`, Preis- UND Nutzungsänderung → zwei Events (`splitChange`),
  Fähigkeitsänderungen → `capabilities_changed` (undefiniert und `null` gelten
  als gleich; unterdrückt innerhalb von **72h** nach `model_added`/`free_added`),
  Datenschutzänderungen → `privacy_changed` (**nicht** bei Erst-Befüllung
  `undefined`/`null` → Wert; reine `validUntil`-Änderungen sind still),
  Free-Model-Events.
- **Fähigkeiten** aus models.dev via `@opencode-ai/models`: Live-API
  (`client.catalog()`, Timeout 10 s) mit Fallback auf den gebündelten Snapshot
  (`@opencode-ai/models/snapshot`, `source` = `live`/`snapshot`). Zuordnung über
  normalisierte Namen (`normalizeName`): zuerst `providers.opencode.models`
  (per ID/Name), dann kanonische `models`-Metadaten (bei Kollisionen exakter
  Normalized-ID-Treffer, sonst erste nach ID sortiert), Ausnahmen via
  `CAPABILITY_OVERRIDES`. Modelle ohne Treffer → `capabilities: null`. Die
  models.dev-Preise werden ignoriert. Hersteller-Anzeige (`provider`):
  `id`-Prefix via `PROVIDER_LABELS` (`glm-flash`/`zai` → `Z.ai`, `muse` →
  `Meta`), ersatzweise `family`, sonst Titel-Schreibweise; Stealth-IDs
  (`STEALTH_IDS`: `big-pickle`, `union-alpha`) → `"OpenCode Stealth"` mit
  Vorrang (bei Enthüllung austragen).
- **Datenschutz:** Die Live-Tabelle hat nur noch `Model | Data retention`
  (Header-Zeile, kein `nth-child`); `findPrivacyTable` akzeptiert Modell- +
  Aufbewahrungs-Header, `parsePrivacyRetentionTable` liest nur
  `retentionDays` (`N days` → Zahl, `0 days` → `true`/ZDR, `Not ZDR` → `false`,
  `–` → unbekannt). `training` kommt aus `go.training` der API (fehlend →
  Worst-Case `true`). Notizen-Liste unter der Tabelle: `valid through October
  31, 2026` → `validUntil` (englische Monatsnamen, `parseEnglishDate`; deutsch
  „gilt bis einschließlich …“ via `parseGermanDate` bleibt). Zuordnung über
  `normalizeName` (eine Zeile gilt für alle Tier-Varianten); Familien-Label
  (z. B. `DeepSeek`) gilt per Präfix für alle Modelle der Familie
  (Exakt-Match zuerst, sonst längster Key). Eine Notiz ohne passendes Modell →
  `ScrapeError`. Modelle ohne eigene Zeile übernehmen via `PRIVACY_FALLBACKS`
  (explizit, z. B. MiniMax M2.5 → M2.7) die Familien-Angabe und werden mit
  `fallback: true` markiert; ohne Fallback bleibt `retentionDays` unbekannt.
- **Peak-Regeln (live):** aus `cost.multipliers` der Go-Modell-API —
  `utc_days.in` → ISO-Wochentage, `utc_hours`-`gte`/`lt` → `windowsUtc`,
  `offPeak.days` = Komplement, `timezone` = `UTC`. Der alte
  Doku-Notizen-Parser (`parsePeakRules`, Wochentags-/Wochenend-/Feiertags-Aliase)
  bleibt als **Legacy** für die HTML-Fixture-Tests und wird im Live-Pfad nicht
  mehr aufgerufen; eine unbekannte oder unparsebare API-Regel → `ScrapeError`.
- **Keine Feiertagsdaten (strikt quellenbindend):** `parseHolidays` bleibt als
  Parser (Feiertage nur, wenn die Quelle sie nennt; Aussage ohne bestimmbares
  Land → rot). Die Quelle nennt keine Feiertage → `peakRules[].holidays` und
  `holidayCalendars` bleiben in `data/latest.json` **leer/fehlend**; **kein**
  Override.
- CHANGELOG.json: neuer `{ id, date, changes }`-Eintrag oben, `id` =
  git-tag-sicherer Run-Zeitstempel (`YYYY-MM-DDTHH-MM-SSZ`, UTC),
  `date` = `YYYY-MM-DD` nur für Anzeige/Groupierung. **Jeder Run** mit
  Änderungen erzeugt einen eigenen Eintrag (kein Day-Merge); ein Eintrag mit
  gleichem `id` wird ersetzt (idempotent bei CI-Wiederholungen). **Leere**
  Einträge (`changes: []`) werden entfernt, bei `changes.length === 0` wird
  kein Eintrag angelegt (auch kein Basis-Snapshot beim ersten Lauf).
  Vorschema-Einträge ohne `id` werden beim Laden via `normalizeChangelogIds`
  mit `id = date` migriert. `validateChangelog` (zod) bricht bei leeren
  Einträgen/unbekannten Typen rot ab. **Minified schreiben**
  (`JSON.stringify(changelog)` — eine Zeile), niemals hübsch formatiert.
  **Kein Pruning/Netting:** Ein status-invertiertes `privacy_changed` innerhalb
  von 1–2 Tagen (auch bei transienter ZDR-Expiry) wird als eigener Eintrag
  geschrieben. Bereits geschriebene Einträge löscht der Scraper nie, weil jeder
  Eintrag bereits ein GitHub-Release hat — ein verwaistes Release bricht den
  Release-Sync (CI rot); `pruneTransientExpiry` wurde 2026-12-14 aus diesem
  Grund entfernt.
- `model_removed.days` = `heute − firstSeen`, `firstSeen` = frühester Snapshot
  in `data/history.json`, der das Modell enthält.
- `data/latest.json`/`data/history.json` werden **nur bei Datenänderungen**
  geschrieben (`changes.length > 0`, `privacyPopulated` — stille
  Erst-Befüllung des `privacy`-Felds, `privacySilentUpdate` — reine
  `validUntil`-Änderung, `plansChanged` — geänderte `plans`-Liste
  (Preise/Guthaben/Reihenfolge), `peakRulesChanged` — geänderte `peakRules`,
  oder stille Anreicherungs-Updates
  `modelIdsPopulated`/`modelTypesPopulated`/`contextWindowPopulated`/`providerPopulated`/`fullIdsPopulated`;
  alle ohne Changelog-Events); sonst bleibt der Stand vom letzten Änderungstag
  erhalten (kein Commit, aber Deploy läuft weiter).
- **Build-Stempel:** `fetchedAt` (der „Stand“ im Footer) wird beim `vite build`
  in `vite.config.ts` (Plugin `stamp-build-time`) auf die **Build-Zeit** gesetzt.
  Das passiert **nur im Build-Output** (gebundeltes JS + `dist/data/latest.json`);
  `data/latest.json` bleibt unverändert → alleinige `fetchedAt`-Änderungen
  erzeugen **keinen Commit**.
- **Legacy-HTML-Fixture-Parser** (`parseHtml`/`parsePageData`): keine Modell-
  Preistabelle, unerwartete Spaltenstruktur oder unparsebare Werte → Fehler.
  Der Live-Scraper bezieht Modelle, Preise und Nutzung aus der Go-Modell-API
  und liest die Pläne weiterhin aus der Plan-Tabelle; Ausfälle dieser benötigten
  Live-Quellen bleiben fatal (`process.exit(1)`).

> **Changelog-Git-History:** `CHANGELOG.json` (strukturierte Änderungs-Events)
> wird bei Änderungen vom CI committet und gepusht
> (`git add CHANGELOG.json data src/data`) → vollständige Git-History der
> Preisänderungen. Ein Lauf **ohne** Änderungen erzeugt **keinen Commit**
> (keine Daten-Diffs, `data/latest.json`/`data/history.json` bleiben
> unangetastet); die Website wird trotzdem täglich deployed.

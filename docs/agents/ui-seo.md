# OCGO Price Tracker — UI, SEO, Prerender (Details)

Nur lesen, wenn du UI-Komponenten/Seiten, Prerender/Hydration, Sprach-Routing oder
Head-SEO änderst. Die verbindlichen Kurzregeln stehen in `AGENTS.md`.

## UI-Regeln (daisyUI 5 / Tailwind 4)

- Nur daisyUI- und Tailwind-Klassen verwenden; Default-Varianten bevorzugen;
  daisyUI-Semantic-Colors (`base-*`, `primary`,
  `badge-success/-error/-warning/-info`), kein `dark:`-Präfix.
- Kein `tailwind.config.js` — Tailwind 4 braucht nur
  `@import "tailwindcss";` + `@plugin "daisyui";` in `src/index.css`.
- Sprache: **Englisch ist Default** unter `/`, Deutsch als echte Subroute `/de/`
  (jeweils eigenes vorgerendertes HTML). Der Pfad ist die Quelle der Wahrheit;
  `?lang=de|en` bleibt als Alias erhalten (alte Links), wird nach der Hydration
  angewandt und die URL anschließend per `replaceState` auf die kanonische
  Pfadform gebracht. Beim Laden von `/` (kein `?lang=`) gilt nach der Hydration:
  gespeicherte localStorage-Wahl (`lang`), sonst Browser-Sprache
  (`navigator.language` beginnt mit `de` → `/de/`) — nicht umgekehrt, `/de/` wird
  nie überschrieben. **Query-Params bleiben beim Sprachwechsel erhalten** (nur
  `lang` wird in die Pfadform überführt). Crawler (ohne `navigator`) sehen auf `/`
  immer Englisch; ein Auto-Redirect passiert nur clientseitig. Theme per
  Inline-Script vor dem Paint (`data-theme` + `window.__OCGO_THEME_DARK__`),
  `basis` in localStorage.
- **Query-Params** (shareable URLs): `sort=field:asc|desc`, `fsort=…`
  (Free-Tabelle), `psort=model:tier:asc|desc` (Datenschutz-Tabelle, Default
  `tier:asc` = schlechteste Stufe oben), `basis=list|full|paid`, `lang=de|en`,
  `cap=image,video,audio,pdf` (Fähigkeiten-Filter Preistabelle, OR-Semantik),
  `fcap=…` (Fähigkeiten-Filter Free-Tabelle, unabhängig von `cap`),
  `allowancePlan=<plan-id>` (Sortier-Plan der `/allowances/`-Seite) — beim Laden
  URL > localStorage, Änderungen via `history.replaceState`.
- Preisbasis-Umschalter: `list` = Listenpreis, `full` = volles Monatsguthaben
  (verfügbar, sobald `creditsMonthly` bekannt ist — für Go, Go Plus **und** Go
  Teams mit $65), `paid` = „Was du zahlst“ (`× {costNum}/Nutzung`) —
  plan-abhängig über den aktiven Plan (`plan.creditsMonthly` /
  `actualPaid(plan)`, per `usageOf(m, plan)`). Nur bei `creditsMonthly: null`
  ist `full` deaktiviert und die UI wechselt auf `list`; Hero und Tooltip nennen
  dann ausdrücklich kein Guthaben. Nutzungsfarben verwenden **eine**
  Klassifikation gegen `plan.creditsMonthly` (100 %): `< paid` = `below-paid`,
  ≤ 25 % = `low`, < 100 % = `partial`, = 100 % = `at-reference`, > 100 % =
  `above-reference` (dunkelgrün `bg-green-800` mit `text-green-50`);
  `creditsMonthly: null` → `unknown` (nie eine erfundene Farbe, nie neutral für
  endliche Werte). Label-Hintergrund und Balkenfüllung derselben Stufe sind
  **identisch** (`usageBadgeClass`/`usageBarClass` teilen die Farbe; Balken sind
  deckend, außer den prozentualen Stufen `bg-error/75` und `bg-success/60`).
  Text auf Badge-/Primärflächen bleibt lesbar: `text-base-content` außer auf der
  dunkelgrünen Stufe (`text-green-50`). `src/fees.ts` enthält die
  Gebührenberechnung (für OpenCode Go derzeit 0).
- Seitenstruktur: Kurzerklärung → Preise-Sektion mit **einer** Steuerleiste
  (Sortierung je Spalte, Preisbasis, Fähigkeiten-Filter, Training-Filter) und
  **drei** Tabellen in DOM-Reihenfolge: Haupt-Tabelle → Decision-Modelle
  (`type: "decision"`, h3 `#decision-models`) → Embedding-Modelle
  (`type: "embedding"`, h3 `#embedding-models`). Die Untertabellen erscheinen nur,
  wenn die Gruppe (nach Filtern) nicht leer ist; Sortierung und Filter gelten für
  alle drei, jede Tabelle hat Drag-to-Scroll `setupDragScroll` auf dem
  `overflow-x-auto`-Container. Jede Modellzeile trägt einen Permalink-Anker
  `#model-<slug>` (`modelAnchorId` in `src/util.ts`: Slug aus Name + Tier, **nie**
  `m.id` — die fehlt bei Decision-/Embedding-Modellen) plus `#`-AnchorLink
  (`AnchorLink`, kopiert die volle URL inkl. Query-Params) → Free-Models-Tabelle
  (neuestes oben, eigene unabhängige Fähigkeiten-Filter-Toggles) →
  Datenschutz-Tabelle (`PrivacyTable`:
  Sortierung Modell/Stufe, Default `tier:asc` = schlechteste Stufe oben; Badges
  `badge-error` Modelltraining / `badge-warning` Aufbewahrung > 0 Tage und „Kein
  ZDR“ (Daten aufbewahrt, Dauer unbekannt) / `badge-success` ZDR /
  `badge-ghost` keine Angabe; „≈“ = Familien-Fallback; „Gültig bis“-Spalte =
  `validUntil` oder „bis auf weiteres“) → Changelog (JSON-Events, i18n-Texte,
  Badges) → Impressum/Datenschutz.
- **Zusätzliche Route `/allowances/` (de: `/de/allowances/`):** `AllowancePage`
  vergleicht die modellbezogenen Monatslimits **aller** Pläne nebeneinander
  (Balken + Anfragen/Monat-Schätzung je Modell), Sortier-Plan per Tabs/
  `?allowancePlan=`; die Balkenfarbe kommt aus derselben
  `usageBadgeClass`/`usageBarClass`-Klassifikation wie die Preistabelle (100 % =
  `creditsMonthly` des jeweiligen Plans). Die 100 %-Erklärung im Intro wird
  **aus den Plan-Daten** gefüllt (`{goCredit}`/`{goPlusCredit}`/`{goTeamsCredit}`/`{teamsPrice}`),
  nicht hartkodiert. Einstieg über den Header-Button („Pläne vergleichen“/
  „Compare plans“, `btn-primary` mit `text-primary-content`), daneben der externe
  Verweis auf `ai-10-usd.all-the.rest`.
- **Peak-Anzeige ist datengetrieben:** `PeakIndicator`/`PriceTable` bekommen
  `peakRules` + optional `holidayCalendars` und rufen
  `src/config/peakPricing.ts` auf. Tooltip/Countdown/`nextTransition`
  berücksichtigen Feiertage (optional, bei uns inert) und `effectiveFrom`; der
  Wochentags-Scope wird aus `peak.days` **generiert**
  (`formatDayScope`/`formatDayList`), nicht hartkodiert. Share-Cards
  (`src/share.ts`, Solid-frei) leiten den Scope ebenfalls aus den Daten ab.
- Quellen-Links (Go, Zen, models.dev), RSS-Link (`releases.atom`) und der
  „Verfügbar seit“-Hinweis stehen ausschließlich im Footer (kein Quellen-Link im
  Free-Models-Header). Changelog-Badges sind richtungsabhängig: `badge-error`
  ↑/− = teurer/weniger, `badge-success` ↓/+ = billiger/mehr, neutral ≈ =
  `badge-ghost`.
- **Changelog-Anzeigereihenfolge = Erstellungsreihenfolge** aus `buildChanges`
  (`plan_added` → `model_added` → `model_removed` →
  `price_changed`/`usage_changed` → `capabilities_changed` →
  `privacy_changed` → `free_*`). Es gibt **keine** Umkehrung im Renderer. Wer die
  Reihenfolge ändern will, ändert sie in `buildChanges` — nicht im UI.
- **Der Sticky-Header darf Inhalt überlagern — das ist gewollt.** In den
  Element-Aufnahmen (`*-changelog.png`, `*-secN.png`) klebt er mittig über dem
  Text, weil der Screenshot zum Element scrollt und der Header
  `position: sticky` ist. Das ist **kein** Befund des Screenshot-Reviews und
  rechtfertigt keinen Anker-Test; es zählt nur, wenn es im Full-Page-PNG sichtbar
  bleibt.

## SEO / Prerender & Sprachen

- **Statisches Pre-Rendering:** `pnpm build` = `tsc --noEmit && node
  scripts/prerender.mjs`. Das Skript baut zuerst den Client (Vite-Config), dann die
  App als SSR-Bundle (`.ssr-build/`, `src/ssr-entry.tsx`, Solid
  `renderToString`) und ersetzt den leeren `<div id="root">` in `dist/index.html`
  durch das vorgerenderte Markup. Crawler/AI-Bots ohne JS sehen damit alle Preise.
- **Hydration:** `src/index.tsx` ruft `hydrate()` (Fallback `render` ohne
  Prerender). Der Client-Build nutzt `solid({ ssr: true })` → `generate: "dom",
  hydratable: true`. `generateHydrationScript()` (aus dem SSR-Bundle via
  `src/ssr-entry.tsx` re-exportiert) wird pro HTML-Datei in den `<head>` injiziert
  — ohne `window._$HY` scheitert `hydrate()`.
- **Sprach-Subrouten:** `dist/index.html` (en) und `dist/de/index.html` (de), dazu
  `dist/allowances/index.html` und `dist/de/allowances/index.html` für die
  Vergleichsseite sowie `dist/models/index.html` und je normalisiertem Modell
  `dist/models/<slug>/index.html` (de unter `dist/de/...`) für den Modell-Verlauf.
  SSR rendert beide Sprachen (`renderApp(lang)`), `base: "/"`
  (absolute Assets, sonst brechen Pfade unter `/de/`). Client-Erstrender =
  Pfad-Sprache, gespeicherte Sprache/`?lang=…`/Sortierung/Filter erst nach der
  Hydration. `?lang=de|en` bleibt Alias; URL wird auf die Pfadform normalisiert.
  hreflang en/de/x-default, Canonical je Datei, `<html lang>` je Datei.
- **Build-Stempel:** `__BUILD_TIME_ISO__` per Vite-`define`, einmalig über
  `process.env.BUILD_STAMP` aus `scripts/prerender.mjs` gesetzt — Client und SSR
  zeigen denselben Footer-„Stand“ (hydration-stabil). `src/buildInfo.ts` liest den
  Wert.
- **Head-SEO (build-generiert in `prerender.mjs`):**
  Title/Description/Canonical/`og:locale` je Sprache, `hreflang`, RSS-Autodiscovery
  (`releases.atom`), JSON-LD (`WebSite` + `ItemList` aller Modelle). Zusätzlich
  `dist/robots.txt` und `dist/sitemap.xml` (beide Sprachen).
- **Tests:** `tests/seo.test.mjs` prüft `dist/` (skip ohne Build);
  `scripts/smoke.mjs` prüft nach dem Build `/`, `/de/`, `/allowances/`,
  `/de/allowances/`, `/models/`, `/de/models/`, eine Detailseite (Link aus der
  Übersicht abgeleitet), `robots.txt`, `sitemap.xml`, `<h1>`, JSON-LD und
  vorgerendertes Markup in `#root`. `pnpm test` läuft in CI vor dem Build auf
  `push`/`pull_request` → die CI-Post-Build-Absicherung übernimmt der Smoke-Test.

## Modell-Verlauf (`/models/`, `/models/<slug>/`)

- **Quelle:** `data/history.json` (append-only Snapshots, `{snapshots:[…]}`) plus
  `data/latest.json` nur für den aktuellen Katalog/Status. `data/latest.json`
  bleibt die einzige Preisquelle der Home-Seite; die History-Seiten zeigen
  ausschließlich Verläufe.
- **Ableitung:** reine, Solid-freie Logik in `src/history.ts`
  (`buildHistoryDataset`). Kein Zwischenartefakt auf Platte: `scripts/prerender.mjs`
  leitet den Datensatz einmal aus dem SSR-Bundle ab (`buildHistoryDataset` wird
  über `src/ssr-entry.tsx` exportiert) und rendert alle Routen daraus. Im
  Dev-Server liefert eine Vite-Middleware (`historyDevApi` in `vite.config.ts`)
  `/__history/index.json` und `/__history/<slug>.json`; der Fetch-Zweig ist
  `import.meta.env.DEV`-geschützt und wird aus Produktions-Bundles entfernt.
- **Normalisierung:** Namens-Tokens mit ≥ 3 Ziffern (Datum/Build, z. B. `1214`,
  `1017`) und `NN% off` werden entfernt; Versionsnummern (`V4` ≠ `V4.1`), Peak/
  Off-Peak, Fast, Free, Contributor, Preview und Tier (`≤/> … tokens`) bleiben
  Teil der Identität. `50% off` ist ein Tier-Wert und wird auf die Basis-Identität
  normalisiert. Die Identität ist Name + Tier; der Slug entsteht daraus mit
  kodierten Vergleichszeichen (`≤`→`lte`, `>`→`gt` …), Kollisionen wirft der
  Build. Die Regel ist bewusst heuristisch (keine Modell-Wissensbasis).
- **Serie:** ein Punkt je Modell und UTC-Tag (letzter Snapshot des Tages
  gewinnt, Roh-Snapshots werden weiter gezählt), Lücken zwischen erstem und
  letztem Auftreten werden als leere Punkte gefüllt (Linie bricht statt zu
  verbinden). Skalares `usage` (Legacy) gehört zu Plan `go`; `usage`-Map: `null`
  = unbegrenzt, fehlender Plan-Schlüssel = Lücke (nicht 0).
- **Einbettung:** Übersicht und Detailseite schreiben ihren Index bzw. ihre Serie
  als `<script type="application/json" id="history-index">` /
  `id="history-series">` ins Markup (`embeddedJson` escaped `<`, `>`, `&`); der
  Client liest sie während der Hydration aus dem DOM (das Markup ist dann
  vollständig geparst). `data/history.json` selbst
  gelangt nie ins Client-Bundle (Test in `tests/history.test.mjs`).
- **Diagramme:** handgeschriebenes Inline-SVG (`src/components/HistoryChart.tsx`,
  keine Chart-Lib/CDN), beim Prerender vollständig gerendert (ohne JS lesbar),
  nach der Hydration mit Crosshair/Tooltip; Preis-Charts je Metrik (Cached Write
  nur bei vorhandenen Werten), Allowance-Chart mit Plan-Tabs und gestrichelten
  100 %-Referenzlinien aus der historischen `creditsMonthly`-Treppe.
- **Home-Einstieg:** nur ein kleines Diagramm-Icon je Modellzeile in allen drei
  Preistabellen (neben Copy/`#`, `aria-label`/`title` de/en) plus ein Button
  „Modell-Verlauf“ im Preise-Header; der Modellname bleibt Text.

## Test-Inventar

- `pnpm test` = Scraper-Unit-Tests (`tests/scrape.test.mjs`), E2E-Sortier-Test
  (`tests/sorting.test.mjs`, echte `PriceTable` per SolidJS-SSR), Peak-
  Auswertungs-Test (`tests/peak.test.mjs`: `isPeakAt`/`nextTransition` + Footer-Zeile
  per SolidJS-SSR, eigener Build in `tests/.ssr-peak/`, gitignored) und
  Share-Vertrags-Test (`tests/share.test.mjs`: `share.ts` ↔ `weighted.ts` laufen
  durch denselben Vite-SSR-Build — ein fehlender Export bricht den Build und
  damit den Test rot ab, statt erst im Browser aufzufallen).
- Weitere Suites im Repo: `tests/allowance.test.mjs`,
  `tests/allowance-page.test.mjs`, `tests/plans.test.mjs`,
  `tests/headings.test.mjs`, `tests/og.test.mjs`, `tests/seo.test.mjs`,
  `tests/gh-retry.test.mjs`, `tests/release-notes.test.mjs`,
  `tests/release-sync.test.mjs`, `tests/history.test.mjs` (Normalisierung,
  Gruppierung, Tages-Dedupe, scalar→go, Lücken, leere Felder, Slug-Eindeutigkeit,
  kein `history.json`-Import in `src/`) und `tests/history-page.test.mjs`
  (SSR der Übersicht/Detailseite: SVG + eingebettete Daten, de/en,
  Unbekannt-Slug-Fallback). Screenshot-Suite: `tests/screenshots/history.spec.ts`
  (Detailseite en/de × hell/dunkel × Desktop/Mobil, Filter- und Plan-Wechsel).
- Scraper-Tests (`tests/scrape.test.mjs`) decken Wochentags-Scope de+en,
  Wochenend- und Feiertags-Auszug, Parser-Fehlerfälle sowie die Invarianten aus
  `PeakRuleSchema`, `HolidayCalendarSchema` und `SnapshotSchema` in
  `scripts/scrape.mjs` ab — inklusive des **Fehlens** der Feiertagsdaten
  (Quelle nennt keine).
- Der Sortier-Test baut die echte `PriceTable`-Komponente per SolidJS-SSR
  (`tests/ssr-entry.tsx`, Vite-Build in `tests/.ssr/`, gitignored) und prüft für
  jede Preisbasis (`list`/`full`/`paid`) × Preisspalte
  (`input`/`output`/`cachedRead`/`cachedWrite`/`cost`) × Richtung, dass die
  gerenderte Reihenfolge exakt der Reihenfolge der **angezeigten** Werte
  (`fieldPrice`/`requestCost`) entspricht — nicht dem rohen Listenpreis.

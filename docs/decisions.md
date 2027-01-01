# Entscheidungen & Begründungen

Projekt-Entscheidungslog, am 2026-12-22 aus `AGENTS.todo.md` hierher migriert und auf die
dauerhaften Entscheidungen verdichtet. Regeln stehen in `AGENTS.md`; offene Punkte werden als
GitHub-Issues in `all-the-rest/ocgo-price-tracker` geführt, nicht mehr hier.

## Entscheidungen 2026-12-22 — Decision-/Embedding-Tabellen + Modell-Permalinks
Anlass: Auftrag „Decision Modelle in eigene Tabelle. Permalink zur Modell id pro modell.“

- [x] **Eigene Decision-/Embedding-Tabellen** (`#decision-models`/`#embedding-models`) im
  Preise-Abschnitt, aber mit dem gemeinsamen Controls-Satz (Sortierung, Preisbasis, Filter)
  statt doppelter Filter-UI.
- [x] **Permalink-Anker aus Modellname + Tier** (`#model-<slug>`, `≤`→`lte`, `>`→`gt`), nicht
  aus `m.id`: Die OpenCode-Modell-ID fehlt bei Decision-/Embedding-Modellen real (`id: null`
  ist korrekt, kein Parser-Fehler); ein Permalink nur bei `m.id` wäre für alle
  Decision-Modelle leer geblieben.
- [x] **Verifikation:** `pnpm typecheck`/`pnpm test` (338/338) grün, `pnpm build` + `pnpm smoke` grün,
  `ratchet check` 6/6, Screenshot-Review der Home-Routen (EN/DE, hell/dunkel, Desktop/Mobil) ohne
  Befund an den neuen Tabellen; die 2 verbleibenden Share-Card-Geometrie-Fehler sind in dieser
  Umgebung vorbestehend (identisch auf HEAD vor der Änderung, 0,7 px Font-Metrik-Overflow).

**Verworfen:** eigene Tabelle mit eigenem Sortier-/Filter-Zustand (doppelte Controls);
Embedding-Modelle in der Haupttabelle lassen; Permalink nur bei `m.id` oder als
`?model=`-Query-Param (Null-ID-Problem, letzterer zusätzlich aufwendiger).

## Entscheidungen 2026-12-22 — Modell-Verlauf mit Diagrammen

Anlass: Auftrag „Modell-Historie als Unterseiten mit Inline-SVG-Diagrammen
(Preise, Allowance), Übersicht aller aktuellen und historischen Modelle, verlinkt
von der Home-Seite.“

- [x] **Normalisierung als reine Heuristik** (`normalizeHistoryName`): eigenständige
  Ziffern-Tokens mit ≥ 3 Stellen (Datum/Build, `1214`, `1017`) und `NN% off`
  fliegen raus; Versionsnummern (`V4` ≠ `V4.1`), Peak/Off-Peak, Fast, Free,
  Contributor, Preview und Tier bleiben in der Identität. `50% off` ist ein
  Tier-Wert und gruppiert auf die Basis-Identität. Grund: History-Namen sind frei
  gewachsene Anzeige-Strings; kurze Zahlen (`Kimi K2.6`, `GPT 5.6`, `Jev 1.14`)
  sind Modellnamen, lange eigenständige Tokens dagegen Datumsstempel.
- [x] **Keine Zwischendateien**: Die Ableitung lebt in `src/history.ts` (Solid-frei,
  testbar); `scripts/prerender.mjs` leitet den Datensatz einmal aus dem SSR-Bundle
  ab, der Dev-Server bekommt eine Vite-Middleware (`historyDevApi`). Grund: kein
  gitignored Artefakt, das beim Dev-Start/Test fehlt oder veraltet.
- [x] **Tages-Dedupe pro Modell, nicht global**: Ein Punkt je UTC-Tag und Modell
  (letzter Snapshot gewinnt). Ein globales „letzter Snapshot je Tag“ verliert
  Modelle, die am selben Tag vor einem anderen verschwinden; Roh-Snapshots werden
  weiterhin gezählt. Lücken zwischen erstem/letztem Auftreten werden als leere
  Punkte gefüllt, damit die Linie bricht statt zu verbinden.
- [x] **Skalares `usage` → Plan `go`** (Legacy-Snapshots ohne Plan-Map), `null` =
  unbegrenzt, fehlender Plan-Schlüssel = Lücke (nicht 0). Grund: `go` war der
  einzige Plan der Legacy-Snapshots; 0 würde unbegrenzte Nutzung falsch als
  ausgeschöpft darstellen.
- [x] **100 %-Referenz als historische Treppe** aus der jeweiligen
  `creditsMonthly` (inkl. alter $80-Go-Guthaben), nicht als heutige Konstante:
  sonst lägen alte Punkte falsch relativ zur Referenz.
- [x] **Einbettung per JSON-Script-Tag** (`history-index`/`history-series`) statt
  `data/history.json` im Bundle: nur die eigene Seite bekommt ihre Serie, SSR und
  Client hydrieren aus derselben Quelle (gleiches Markup). Der Client liest das
  JSON während der Hydration aus dem DOM (das Markup ist dann vollständig geparst).
- [x] **Slug = normalisierter Name + Tier** mit kodierten Vergleichszeichen
  (`≤`→`lte`, `>`→`gt`); eine Build-Invariante wirft bei Kollisionen, statt zwei
  Modelle auf eine URL zu legen.
- [x] **Handgeschriebenes Inline-SVG** statt Chart-Lib: keine externen Libs/Fonts
  (Projektregel), vollständig vorgerendert lesbar, Tooltip/Crosshair erst nach
  der Hydration.
- [x] **Verifikation:** `pnpm typecheck`, `pnpm test` (360), `pnpm build`,
  `pnpm smoke`, `ratchet check` 6/6, `pnpm test:screenshots` (neue Specs grün;
  nur die 2 vorbestehenden Share-Card-Geometrie-Fehler in dieser Umgebung).

**Verworfen:** globales Tages-Dedupe (verliert Modelle); Chart-Lib oder
CDN-Abhängigkeit; `history.json` ins Client-Bundle importieren oder als
statisches Asset ausliefern (jede Seite soll nur ihre Serie kennen); generierte
Zwischendateien in `src/data/` (Dev/Test müssten sie erst erzeugen); Feiertags-
Overrides oder eine Modell-Wissensbasis für die Namens-Normalisierung.

## Entscheidungen 2026-12-14 — Quellenwiderspruch `go.training` an OpenCode melden
- [x] **Meldung als öffentlicher GitHub-Bug-Report** bei `anomalyco/opencode`
  (https://github.com/anomalyco/opencode/issues/70857) statt nur per E-Mail: Es gibt keine
  offizielle Support-Mail (nur `help@`/`hello@anoma.ly`), ein Issue ist mit Belegen
  nachverfolgbar. Der Tracker-Code bleibt unverändert — kein stiller Vorrang-Wechsel
  API ↔ Doku.

## Entscheidungen 2026-12-14 — CI-Reparatur: Prune entfernt, Changelog-Einträge wiederhergestellt
- [x] **`pruneTransientExpiry` entfernt:** Es hatte bereits veröffentlichte Changelog-Einträge
  gelöscht → verwaistes Release → Sync-Check rot. Bereits geschriebene (released) Einträge
  werden nie mehr automatisch gelöscht oder genettet; eine transiente Expiry erscheint als
  Worst-Case-/Renewal-Eintrag.

## Entscheidungen 2026-11-25 — Dependabot-Auto-Merge bei Konflikten
- [x] **Retry im selben Lauf:** Merge-Status erst nach dem CI-Wait lesen; bei `dirty`/`behind`
  per `gh pr update-branch` einen Merge-Commit pushen und den bereits geprüften Head mit
  grünem main direkt mergen. Die Ruleset `Guard: no deletion or force-push` verbietet
  Force-Push/Rebase.
- [x] **Skip statt rot:** Bei `unknown`/leerem Status oder echtem Inhaltskonflikt endet der
  Lauf mit Warnung; der Dependabot-PR bleibt offen für manuelle Auflösung, die PR-CI wird
  nicht dauerhaft rot.

**Verworfen:** `@dependabot rebase` (Ruleset blockiert Force-Push); `update-branch` +
Warten auf einen neuen `synchronize`-Lauf (GITHUB_TOKEN-Events erzeugen keine regulären
PR-Checks).

## Entscheidungen 2026-11-23 — CI-Resilienz (Scraper + Release)
- [x] **Asymmetrische Kontext-Overrides:** mindestens ein Input-/Output-Override (maximal je
  einer); fehlt eine Seite, übernimmt die Stufe `> N K tokens` den Basispreis dieser Seite.
  Grund: Modelle mit Output-Preis 0 haben nichts zu überschreiben. Mehr als je ein
  Override → weiter `ScrapeError`.
- [x] **Release-Retries:** `gh`-Aufrufe mit Timeout + Retry/Backoff, `release create` vor dem
  Retry auf Existenz prüfen (Idempotenz); echte Divergenzen bleiben rot.

## Entscheidungen 2026-11-17 — Go-Modell-API statt HTML-Preistabellen
Anlass: Go-Doku ohne Preistabellen, Verweis auf `go/v1/models` (Issue #19).

- [x] **Live-Quelle ist die Go-Modell-API** (`go/v1/models`) für Modelle, Tokenpreise,
  Nutzung und Peak-Regeln; die Go-Seite liefert nur noch Plan-Tabelle und Datenschutz.
- [x] **Tier-Erhalt:** Kontext-Override → `≤/> N K tokens`, `utc_days` → Off-Peak/Peak +
  `peakRules` (UTC), Datums-Aktion → `<P>% off` bzw. `factor × Basis`.
- [x] **Patterns:** Die API dokumentiert keine Muster → `DEFAULT_PATTERN` für Preiszeilen;
  die HTML-Parser bleiben Legacy für Fixtures.
- [x] **Privacy:** `training` aus `go.training`, Retention/`validUntil` weiter aus der Doku.

## Entscheidungen 2026-10-12 — v2-Migration (`/docs/de/` → `/v2/docs/console/`)
- [x] **Neue Quellen:** `/v2/docs/console/go/` und `/v2/docs/console/models/` (englisch,
  `Accept-Language: en-US`); die alten `/zen`-Seiten sind JS-rendered und ungeeignet, keine
  stillen Fallbacks (`ScrapeError` bei 404/leer).
- [x] **Englische Werte:** Privacy, Patterns, Free-Footnotes und Privacy-Notiz englisch
  geparst; deutsche Aliase bleiben als Kompatibilität.
- [x] **Fixtures/Tests:** `go-en.html`/`models-en.html` ersetzen die DE-Fixtures; weiterhin
  keine Zahlen-Pins auf `data/latest.json`.
- [x] **Badge-Farben:** Klassifikation gegen `plan.creditsMonthly` (≤25 % rot, <100 % gelb,
  100 % grün, >100 % dunkelgrün, unter `actualPaid` dunkelrot); Gebühren in `src/fees.ts`.
- [x] **Smoke-Host-Quirk:** kein Repo-Fix; lokal `NODE_OPTIONS=--dns-result-order=ipv4first`
  (vite-Preview lauscht hier nur auf `::1`), CI unverändert.

## Entscheidungen 2026-09-30 — datengetriebene Peak-Regeln (peakHours → peakRules)
- [x] **`peakRules` + optional `holidayCalendars` statt `peakHours`:** Feldnamen laut Schema
  in `scripts/scrape.mjs`, ISO-Wochentage 1=Mo…7=So. `offPeak.days` ist das Komplement von
  `peak.days` (Schema-Invariante); eine explizit genannte Wochenend-Angabe dient nur als
  Konsistenz-Check (Widerspruch → `ScrapeError`).
- [x] **Strikt quellenbindend, keine Feiertagsdaten:** Die OpenCode-Doku nennt keine
  Feiertage (live verifiziert) → `holidays`/`holidayCalendars` bleiben leer/fehlend.
  `parseHolidays` bleibt als Parser (Aussage ohne Land → rot).
- [x] **Eine Auswertungsquelle:** `src/config/peakPricing.ts` (`isPeakAt`, `nextTransition`, …),
  Wochentag/Feiertag immer in `rule.timezone`, kein 调休/`isWorkday`; hartkodierte
  Wochenend-Konstanten entfernt.
- [x] **i18n/Share aus den Daten:** Scope/Wochenendtage generiert (`peak.days`), keine
  hartkodierte Prosa, keine Footer-Feiertagszeile.
- [x] **Legacy-Pfad bleibt nur im Consumer:** `ai-10-usd` toleriert `peakHours` und
  `peakRules`; dieses Repo schreibt nur `peakRules`.

### Verworfen (nicht implementieren)
- Feiertage/`PEAK_HOLIDAY_OVERRIDES` aus der verlinkten DeepSeek-Originaldoku übernehmen —
  versteckte Annahme außerhalb der Tracker-Quelle; der `chinese-days`-Frische-Guard entfällt
  damit.
- `peakHours` als Legacy-Feld neben `peakRules` behalten — Dual-Toleranz gehört in den
  Consumer, nicht in die Daten.
- Hartkodierte Wochenend-Konstanten behalten und nur den Scope ergänzen; `parsePeakHours`-
  Namen beibehalten (Rückgabe ist keine Stunden-Map mehr).
- Feiertags-Aussage ohne Land auf einen Default-Kalender abbilden — `parseHolidays` wirft
  stattdessen `ScrapeError`.

## Entscheidungen 2026-09-28 — zwei OpenCode-Go-Pläne (Go $10 / Go Plus $40)
- [x] **Plan-Map statt planabhängiger Vorberechnung:** `models[].usage` ist eine Map,
  `plans[]` kommt aus der Plan-Tabelle; `monthlyCredit`, `multiplier` und `effective*` sind
  entfernt, die Rechnung liegt in `src/weighted.ts` (eine Quelle der Wahrheit).
- [x] **`creditsMonthly` ist das SOLL-Guthaben und die einzige 100 %-Referenz**; fehlende
  Plan-Tabelle → rot, kein Fallback.
- [x] **Plan-Zuordnung über ARIA**, nicht Position; Preis-Kreuzprüfung über die Pläne
  (Tokenpreise sind laut Doku identisch), Abweichung → rot.
- [x] **Changelog plan-aware:** `usage_changed` = ein Event pro Modell mit
  `plans: [{plan, from, to}]` (Legacy ohne `plans` bleibt gültig); nur `usage_changed`/
  `plan_added` sind plan-spezifisch, Einträge ohne verbleibendes Event verschwinden.
- [x] **`freeModels` plan-unabhängig** (kein `usage`/`plan`, Schema `.strict()`, UI filtert
  nie nach Plan).
- [x] **`plan_added`:** genau ein Event, Nutzungsänderungen des neuen Plans im selben Lauf
  unterdrückt (vorher existierte nichts).
- [x] **Schema-Bruch-Reihenfolge:** erst Consumer lokal anpassen + prüfen, dann committen,
  dann `repository_dispatch`; `history.json` bei Divergenz als chronologische Union führen,
  nicht überschreiben.
- [x] **`fieldPrice` bei unbegrenzter Nutzung:** Basis `full` → Listenpreis, Basis `paid` →
  `null` (`–`).

### Changelog-Reihenfolge & Review-Notizen
- [x] Der Renderer zeigt `entry.changes` in Erstellungsreihenfolge, keine Umkehrung; wer die
  Reihenfolge ändern will, ändert `buildChanges`, nicht das UI.
- [x] Sticky-Header-Überlagerung in `*-changelog.png`/`*-secN.png` ist gewollt (kein Befund,
  kein Anker-Test); nur das Full-Page-PNG unterhalb des Folds zählt.

### Verworfen (nicht implementieren)
- „Alle Events außer den Zen-Free-Models sind plan-spezifisch" inkl. Modell-Verfügbarkeit pro
  Plan: hätte ein plan-spezifisches Preismodell bedeutet, obwohl die Doku identische
  Tokenpreise zusichert. Bei echter Divergenz wäre das ein neues Schema, kein Patch.

## Share-Cards (Portrait-Regel)
- [x] Portrait-Presets füllen die Höhe mit **Constraints statt uninteressanten Modellen**
  (kompakte Zeilen, max. eine Constraint-Zeile pro Modell, kompakter Constraints-Block);
  Landscape-Presets zeigen Top 5 ohne Constraints.
- [x] Karten übernehmen Basis, Theme, Sprache und Filter der Hauptseite (Deep-Link
  round-trip) und sortieren wie die Haupttabelle; TopN pro Preset, Legacy-Params (`?topN=`,
  `?basis=`) werden toleriert und ignoriert.
- [x] Peak-/Off-Peak-Angaben immer mit UTC-Fenster und Wochentags-Scope aus den Daten
  (DE+EN); Footer bottom-anchored (Domain links, Datum/Uhrzeit rechts).

## Zahlen-Pins auf generierte Daten (CI-Stopp 2026-10-02)
- [x] **Keine harten Zahlen-Assertions gegen generierte Live-Daten**; Tests nutzen
  Struktur-Invarianten, Zahlen nur gegen Fixtures und selbstgebaute Changelog-Eingaben.
  Auslöser: ein Pin auf `freeModels.length` machte die CI rot, bevor der Scrape überhaupt
  laufen konnte.
- [x] **Abdeckung lebt im Scrape:** `assertNonEmptyCatalog()` für `plans`/`models` (benannt
  für lesbare Fehler) und `fetchZenFreeModels` wirft bei nicht erreichbarer Zen-Doku ohne
  Vorlauf `ScrapeError`; `freeModels` selbst darf legitim 0 sein.
- [x] Schwester-Repos geprüft: keine harten Pins auf generierte Daten (nur Fixture-Pins).

### Verworfen
- Zahl hochzählen (Symptomkur, bricht beim nächsten Katalogwechsel); den Test als
  nicht-blockierend markieren oder nach den Commit verschieben (der Pin war die Ursache,
  nicht die Reihenfolge; grün mit leerem Katalog wäre schlimmer).

## Browser-Konsolen-Test (Playwright, Follow-up zum Smoke-Test)
- [x] Playwright-Test, der die Seite im echten Browser lädt und Konsolen-Fehler/pageerrors
  als Fehler wertet (fängt JS-Laufzeitfehler, die Build + `pnpm smoke` nicht sehen).
  Eigene Suite/config (`playwright.console.config.ts`, `tests/console-errors/console-errors.spec.ts`),
  nicht in die Screenshot-Suite; in CI nach dem Smoke-Step (`pnpm test:console`);
  Prüft den gebauten `dist`-Stand per IPv4-Preview; Browser via `playwright install` / Container-Image.
  → GitHub-Issue: https://github.com/all-the-rest/ocgo-price-tracker/issues/36

## Entscheidungen 2026-10-14 — Doku-Änderung (CI-Reparatur)
- [x] **Peak-Notiz-Listen tolerant:** Einträge ohne Familien-Präfix matchen über ein von
  Geschwister-Einträgen belegtes Präfix; ein aus dem Eintrag entferntes Modell ist kein
  Parse-Fehler, eine Notiz ohne zuordenbares Modell bleibt rot (Gate gegen stille
  Parser-Rückfälle).
- [x] **Default-Anfragemuster statt hartem Abbruch:** dokumentiertes Muster >
  Familien-Fallback > `DEFAULT_PATTERN` (Command-Code-Durchschnittsnachricht, identisch zu
  `ai-10-usd`) für alle Zeilen, die `isPricedRow` als bepreist einstuft; `isPricedRow` ist
  die eine Wahrheit für Scrape-Default und zod-Backstop. Grund: EIN unvollständig
  ausgerolltes Modell blockierte sonst den gesamten Lauf und alle Preis-Updates.

### Verworfen
- Einmal-Override nur für Gemini (`PATTERN_OVERRIDES`): beim nächsten Rollout wieder rot;
  ein Default gilt für alle musterlosen Preis-Zeilen.

## Entscheidungen 2026-10-14 — Go-Referral-CTA entfernt
- [x] **Gesamte Go-Empfehlungskarte im Hero entfernt**, nicht nur der `?ref=`-Param
  (interaktive Klärung: „Remove whole Go CTA“); Button, Referral-Hinweis, Badge und
  Benefit-Text entfallen, i18n-Keys und `HEADING_IDS.go` mit.

## Ausgelagerte Belege (aus `AGENTS.md` verschoben)
- **5/95-Gewichtung in `requestCost`**: 5 % Input-Preis + 95 % Cached-Write-Preis für
  Input-Tokens, basierend auf beobachteter Nutzung; die Regel steht in `AGENTS.md`.

## Entscheidungen 2026-10-29 — Go Teams: $65 als SOLL-Guthaben (100 %)
- [x] **`creditsMonthly` ist das SOLL-Guthaben und der einzige 100 %-Bezugspunkt:**
  Go 60, Go Plus 240 (4× Go), Go Teams 65 (Go + $5) — eine Anzeige-/Vergleichsentscheidung,
  keine Quellenbehauptung (Herleitung in `creditsMonthlyForPlan`).
- [x] **`usageColorReferenceMonthly` entfernt:** eine Zahl, eine Bedeutung statt zweier
  Zahlen für denselben Sachverhalt.
- [x] **„Volles Guthaben“ auch für Go Teams**, Label-Hintergrund == Balkenfarbe (dieselbe
  Klassifikation), Go Teams nie neutral.
- [x] **Vergleichsseite `/allowances/`** (de `/de/allowances/`) mit `allowancePlan`-Param
  und Header-Button.

### Verworfen
- Go Teams ohne Gesamtguthaben (`creditsMonthly: null`, Vollbasis deaktiviert): vom Nutzer
  verworfen, der SOLL-Pool gilt als bekannt.
- `usageColorReferenceMonthly` als reine Farbreferenz neben `creditsMonthly`: zwei Zahlen
  für denselben Sachverhalt.
- $65 als Quellenfaktum dokumentieren: die Doku belegt nur Go-Limits + $5/Modell; die
  Formulierung bleibt „SOLL-/Vergleichsbasis“.

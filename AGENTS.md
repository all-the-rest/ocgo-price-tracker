# AGENTS.md

**Nur Regeln, keine Entscheidungen:** Diese Datei enthält ausschließlich Regeln — Anweisungen, die für jede Arbeit in diesem Repo gelten. Dauerhafte Entscheidungen, Begründungen, Messwerte und Historie gehören nicht hierher, sondern in `docs/`/`features/` bzw. die Projekt-Doku (Entscheidungslog: `docs/decisions.md`); offene Punkte als GitHub-Issues; Erledigtes in die Git-Historie.

## Projektüberblick

Preis-Tracking für OpenCode Go. Ein täglicher GitHub-Actions-Lauf liest die
Console-Docs (`https://opencode.ai/v2/docs/console/go/`) für Pläne und Datenschutz
sowie die Go-Modell-API (`https://opencode.ai/inference/go/v1/models`) für Modelle,
Tokenpreise, Nutzung und Peak-Regeln; er berechnet die Preise auf Basis des vollen
Monatsguthabens (Effektivpreis = Listpreis × Guthaben/Nutzung) und stellt eine
statische SolidJS-Seite unter `https://ocgo-pricing.all-the.rest` bereit.
OpenCode Go hat **drei Abonnemente**: **Go** ($10/Monat), **Go Plus** ($40/Monat)
und **Go Teams** ($20/Mitglied/Monat, Mindestbesetzung 2). Die Tokenpreise sind in
allen Plänen identisch, die **Nutzung pro Modell ist pro Plan verschieden** — die
API liefert sie als `go.monthly_usage`; die Seite hat Plan-Tabs, `models[].usage` ist eine **Plan-Map**.

Datenquellen: Go-Seite für Pläne/Privacy/Aufbewahrung/Fußnoten, Go-Modell-API für
Modelle/Preise/Nutzung/Peak, Models-Seite für die Free-Modelle.

- Repo (remote): `all-the-rest/ocgo-price-tracker`
- GitHub Pages Custom Domain: `ocgo-pricing.all-the.rest` (CNAME)

## Stack

- SolidJS 1.9 + Vite 8 (`vite-plugin-solid`), TypeScript 7 (`tsc --noEmit`)
- Tailwind CSS 4 + daisyUI 5 — lokal gebündelt, **keine externen Fonts/Libs via URL**
- Scraper: Node ≥22, `scripts/scrape.mjs` mit cheerio + `@opencode-ai/models` (nur devDependencies)
- Paketmanager: pnpm — die `packageManager`-Version in `package.json` ist maßgeblich (CI liest sie)
- Deployment: GitHub Pages (`upload-pages-artifact` + `deploy-pages`), CNAME im `public/`

## Befehle

```bash
pnpm install          # Lockfile ist versioniert (lockfileVersion 9)
pnpm scrape           # holt Daten → aktualisiert data/latest.json, data/history.json, CHANGELOG.json, src/data/changelog.json
pnpm test             # Scraper-Unit-Tests (node --test, Fixtures tests/fixtures/go-en.html + go-models.json + models-en.html)
pnpm dev              # Dev-Server
pnpm build            # Typecheck + Prerender (scripts/prerender.mjs) → dist/ (HTML je Route×Sprache, inkl. dist/data/latest.json)
pnpm smoke            # Smoke-Test auf dist/: Artefakte + Assets + Preview-HTTP (/ , /de/ , /allowances/ , /de/allowances/ , /data/latest.json) — ohne Browser
pnpm test:screenshots # Playwright-Screenshots (playwright.screenshots.config.ts, Port 5177, gateet nie CI)
pnpm test:contrast    # Playwright-Kontrast-Matrix (playwright.contrast.config.ts)
pnpm test:console     # Playwright-Konsolen-Fehler (playwright.console.config.ts, Port 5179, in CI nach smoke)
pnpm preview          # dist/ lokal serven
pnpm typecheck        # nur tsc --noEmit
```

> **Changelog-Git-History:** `CHANGELOG.json` (strukturierte Änderungs-Events) wird bei Änderungen vom CI committet und gepusht
> (`git add CHANGELOG.json data src/data`) → vollständige Git-History der Preisänderungen. Ein Lauf **ohne** Änderungen erzeugt
> **keinen Commit** (keine Daten-Diffs, `data/latest.json`/`data/history.json` bleiben unangetastet); die Website wird trotzdem täglich deployed.

| Aufgabe | Zuerst lesen |
|---|---|
| `data/latest.json`-Beispiel/Feldregeln, alle Scraper-/Changelog-Details, Privacy/Capabilities/Peak-Legacy | `docs/agents/data-scraper.md` |
| UI-Seiten im Detail, Prerender/Hydration, Head-SEO, Test-Inventar | `docs/agents/ui-seo.md` |

## Datenmodell (Kurzregeln)

- `usage` = **Plan-Map** (Schlüssel exakt `plans[].id`; `null` = unbegrenzte Nutzung, nicht zwingend Preis 0). `creditsMonthly` = SOLL-Guthaben = **einzige** 100 %-Referenz (Go/Plus 6× Preis = 60/240; Go Teams Go + einmalig $5 = 65, nicht $5×Modelle; unbekannt `null` → `unknown`). Kein separates Referenzfeld.
- `type` = Modell-Typ aus der Go-API (`chat`/`decision`/`embedding`; Default `chat`, Schema optional für ältere Snapshots). Decision/Embedding rendert die UI in eigenen Untertabellen der Preise-Sektion. Befüllung ist ein stilles Daten-Update (`modelTypesPopulated`) ohne Changelog-Event.
- **Keine vorberechneten Effektivpreise** im Datensatz (kein `multiplier`/`effective*`/`monthlyCredit`); Rechnung einmal in der UI (`src/weighted.ts`). Fehlt `monthly_usage` oder ist es null, wird `usage` für alle Pläne null; eine vorhandene Map mit ausschließlich null-Werten bedeutet ebenfalls unbegrenzt. Das sagt nichts über Tokenpreise aus: nur fehlende Preisfelder einer unbegrenzten Zeile werden mit 0 ergänzt, vorhandene Preise bleiben erhalten.
- `pattern` ist unabhängig von `usage` erforderlich, wenn `isPricedRow` einen positiven `input`-, `output`- oder `cachedRead`-Preis findet; andernfalls bleibt es null. Die API liefert keine Muster → `DEFAULT_PATTERN = 800/50.000/162` für bepreiste Zeilen (Legacy-Parser nur Fixtures). `cachedWrite: null` = Input-Preis in der 5/95-Heuristik, Tabelle zeigt `-`.
- `capabilities` nur Fähigkeiten aus models.dev (Preise ignoriert); `privacy` Semantik (`retentionDays`: `true`=ZDR, `false`=kein ZDR unbekannt, Zahl=Tage, fehlend=„–“; `training: true` = Fallback, Overrides zuerst; Free-Modelle aus der Models-Fußnote, **nicht** der Go-Tabelle) — Details: Referenz.
- `peakRules` (Normalform-Key): `{timezone, effectiveFrom?, peak{days,windowsUtc}, offPeak{days,allDay}, holidays?}`; ISO-Tage 1=Mo…7=So, `offPeak.days` = Komplement, `timezone` = IANA-Bewertungszone (DeepSeek live `UTC` aus `utc_days`), `effectiveFrom` nur wenn Quelle nennt. **Strikt quellenbindend:** `holidays`/`holidayCalendars` optional in Typ/zod, live **nicht befüllt** (Quelle nennt keine Feiertage), keine Overrides. zod: Tage nicht leer/duplikatfrei/disjunkt={1..7}, IANA gültig, Kalender-Referenz muss existieren, `dates` strikt aufsteigend ≤ `coveredThrough` (Verstoß → rot).
- **Peak-Auswertung einmal** in `src/config/peakPricing.ts` (`isPeakAt`/`nextTransition`): Feiertag (Zone) → Off-Peak, sonst Tag∈`peak.days` + Stunde∈Fenster → Peak, vor `effectiveFrom` kein Peak; kein 调休/`isWorkday`.
- **`freeModels` plan-unabhängig:** kein `usage`/`plan` (`FreeModelSchema.strict()`), UI filtert Free-/Privacy-Tabellen nie nach Plan, Events plan-unabhängig; `usage`-Map nur für `models[]`. Details zu Gratis-/unbegrenzten Katalogzeilen: Referenz; Modellnamen sind dynamisch und nicht festgeschrieben. `history.json={snapshots:[…]}`, append nur bei Änderungen.
- **Changelog:** `CHANGELOG.json` **minified** (eine Zeile, nie hübsch formatieren). Event-Formen/Payloads im Detail: Referenz (`text` mit de/en, `model_added/removed`, `price_changed` mit `fields`, **plan-aware** `usage_changed` ein Event/Modell nur geänderte Pläne, `plan_added` genau eins + Nutzungsänderung im selben Lauf unterdrückt, `capabilities_changed`, `privacy_changed` nicht bei Erstbefüllung/reiner `validUntil`-Änderung, `free_*`). Preis- **und** Nutzungsänderung = **zwei** Events; keine `baseline`/`pricing_changed`; Einträge immer `changes.length>0`; **jeder Run** eigener Eintrag (`id`=Run-Zeit, kein Day-Merge, idempotent pro `id`).
- **Manuelle Patches** (z. B. `CAPABILITY_OVERRIDES`, Schema-Migrationen): erzeugte Scrape-Events **manuell aus Changelog entfernen** (Fehlerkorrektur, keine Quelländerung; Daten behalten korrigierte Werte) — es bleibt nur übrig, was sich an der Quelle geändert hat.

## Scraper-Regeln (`scripts/scrape.mjs`)

- **Live-Quelle Go-Modell-API** (`GO_MODELS_URL`, `fetchGoModels`; Payload muss `{object:"list",data:[…]}` sein, sonst `ScrapeError`): Modelle/Preise (`cost.text.*` + Overrides), `cost.multipliers` (Peak/Datum), `go.monthly_usage` (Plan-Map), `go.training`. Tier-Gesetz (Kontext-Override → `≤/> N K tokens`, `utc_days` → Off-Peak/Peak-Zeilen + `peakRules`, Datums-Aktion → `<P>% off` dann `factor×Basis`; max. 1 Override je Seite, bei beiden gleiche Schwelle, fehlende Seite erbt Basis — sonst `ScrapeError`), `cache.write` als Zahl/kürzeste TTL-Map (sonst null). Fehlt `monthly_usage` oder ist es null, wird Nutzung für alle Pläne als null (unbegrenzt) ausgegeben; bei vorhandener Plan-Map müssen alle Plan-IDs enthalten sein (sonst `ScrapeError`). Details: Referenz.
- **Pläne** aus der Plan-Tabelle (de-Aliase bleiben); `creditsMonthly`-SOLL wie oben (`creditsMonthlyForPlan`); fehlende Tabelle/Preis → `ScrapeError`. Namen per `canonicalModelName`/`MODEL_NAME_ALIASES` (+`canonicalFreeName`) normalisieren (nie add/remove bei Umbenennung; Events mit stabiler Altschreibweise).
- **Legacy nur Fixtures:** HTML-Preisparsing, Nutzungs-Boni (API ist einzige Live-Quelle, Landingpage wird nicht gefetcht), Muster-Parser (Komma = Tausender, nie Dezimal lesen; Details: Referenz). Bepreiste Zeilen ohne Muster → Default-Pattern.
- **zod/Abdeckung:** `pattern` ist erforderlich, wenn `isPricedRow` einen positiven `input`-, `output`- oder `cachedRead`-Preis findet — unabhängig von der Usage-Map; ohne solche Preise darf es fehlen. `usage`-Keys exakt = Plan-IDs, `FreeModelSchema.strict()` — Verstoß Exit 1/CI rot. `assertNonEmptyCatalog`: leere `plans`/`models` rot (**keine Zahlen pinnen**); `freeModels` bewusst ausgenommen (0 ist legitim). Zen-Fetch: erreichbar+leer = ok; unerreichbar+Vorlauf = behalten+Warnung; unerreichbar+leer = `ScrapeError` (gehört nicht in `assertNonEmptyCatalog`).
- **Diff:** wie Referenz (Preis Toleranz 1e-9, Preis+Nutzung = 2 Events, Capabilities 72h-Suppression, Privacy nicht bei Erstbefüllung/reinem `validUntil`).
- **Fähigkeiten/Privacy** (Details + Fallback-Ketten: Referenz): models.dev live (10s) → Snapshot, Preise ignoriert, ohne Treffer `null`, Ausnahmen `CAPABILITY_OVERRIDES`, Provider-Labels/Stealth-Regeln wie in der Referenz. Privacy nur über Header-Zeile (kein nth-child), `training` aus der API (fehlend = Worst-Case `true`), Notiz ohne Modell → `ScrapeError`, Familien-Fallbacks explizit mit `fallback: true`.
- **Peak live** aus `cost.multipliers` (`utc_days`/`utc_hours`, Zone `UTC`); Doku-Parser bleibt Legacy (nur Fixtures); unbekannte Regel → `ScrapeError`. **Keine Feiertagsdaten** (`parseHolidays` bleibt Parser; live leer/fehlend, kein Override; Aussage ohne Land → rot).
- **Changelog/Schreiben:** Eintrag oben, `id` git-tag-sicher `YYYY-MM-DDTHH-MM-SSZ`, `date` nur Anzeige. Jeder Run eigener Eintrag (gleiche `id` ersetzt/idempotent), leere entfernen/nie anlegen, Alt-Einträge ohne `id` per `normalizeChangelogIds` migrieren, `validateChangelog` rot bei leer/unbekannt. **Minified**, **kein Pruning/Netting** (invertiertes `privacy_changed` bleibt eigener Eintrag; geschriebene Einträge nie löschen — verwaistes Release bricht Sync rot; `pruneTransientExpiry` 2026-12-14 entfernt). `model_removed.days = heute − firstSeen` (frühester History-Snapshot).
- Daten nur bei Änderung schreiben (`changes>0` oder stille Fälle `privacyPopulated`/`privacySilentUpdate`/`plansChanged`/`peakRulesChanged`/Anreicherungen `*Populated` — alle ohne Events); sonst Stand behalten (kein Commit, Deploy läuft). `fetchedAt`-Stempel nur im Build-Output (`stamp-build-time`) — alleinige Änderung erzeugt **keinen Commit**. Parsing-Fehler → Exit 1/CI rot.

## UI-Regeln (daisyUI 5 / Tailwind 4)

- Nur daisyUI- und Tailwind-Klassen verwenden; Default-Varianten bevorzugen; daisyUI-Semantic-Colors (`base-*`, `primary`, `badge-success/-error/-warning/-info`), kein `dark:`-Präfix.
- Kein `tailwind.config.js` — Tailwind 4 braucht nur `@import "tailwindcss";` + `@plugin "daisyui";` in `src/index.css`.
- Sprache: **Englisch ist Default** unter `/`, Deutsch als echte Subroute `/de/` (jeweils eigenes vorgerendertes HTML). Der Pfad ist die Quelle der Wahrheit; `?lang=de|en` bleibt als Alias erhalten (alte Links), wird nach der Hydration angewandt und die URL anschließend per `replaceState` auf die kanonische Pfadform gebracht. Beim Laden von `/` (kein `?lang=`) gilt nach der Hydration: gespeicherte localStorage-Wahl (`lang`), sonst Browser-Sprache (`navigator.language` beginnt mit `de` → `/de/`) — nicht umgekehrt, `/de/` wird nie überschrieben. **Query-Params bleiben beim Sprachwechsel erhalten** (nur `lang` wird in die Pfadform überführt). Crawler (ohne `navigator`) sehen auf `/` immer Englisch; ein Auto-Redirect passiert nur clientseitig. Theme per Inline-Script vor dem Paint (`data-theme` + `window.__OCGO_THEME_DARK__`), `basis` in localStorage.
- **Query-Params** (shareable URLs): `sort=field:asc|desc`, `fsort=…` (Free-Tabelle), `psort=model:tier:asc|desc` (Datenschutz-Tabelle, Default `tier:asc` = schlechteste Stufe oben), `basis=list|full|paid`, `lang=de|en`, `cap=image,video,audio,pdf` (Fähigkeiten-Filter Preistabelle, OR-Semantik), `fcap=…` (Fähigkeiten-Filter Free-Tabelle, unabhängig von `cap`), `allowancePlan=<plan-id>` (Sortier-Plan der `/allowances/`-Seite) — beim Laden URL > localStorage, Änderungen via `history.replaceState`.
- Preisbasis-Umschalter: `list` = Listenpreis, `full` = volles Monatsguthaben (verfügbar, sobald `creditsMonthly` bekannt ist — für Go, Go Plus **und** Go Teams mit $65), `paid` = „Was du zahlst“ (`× {costNum}/Nutzung`) — plan-abhängig über den aktiven Plan (`plan.creditsMonthly` / `actualPaid(plan)`, per `usageOf(m, plan)`). Nur bei `creditsMonthly: null` ist `full` deaktiviert und die UI wechselt auf `list`; Hero und Tooltip nennen dann ausdrücklich kein Guthaben. Nutzungsfarben verwenden **eine** Klassifikation gegen `plan.creditsMonthly` (100 %): `< paid` = `below-paid`, ≤ 25 % = `low`, < 100 % = `partial`, = 100 % = `at-reference`, > 100 % = `above-reference` (dunkelgrün `bg-green-800` mit `text-green-50`); `creditsMonthly: null` → `unknown` (nie eine erfundene Farbe, nie neutral für endliche Werte). Label-Hintergrund und Balkenfüllung derselben Stufe sind **identisch** (`usageBadgeClass`/`usageBarClass` teilen die Farbe; Balken sind deckend, außer den prozentualen Stufen `bg-error/75` und `bg-success/60`). Text auf Badge-/Primärflächen bleibt lesbar: `text-base-content` außer auf der dunkelgrünen Stufe (`text-green-50`). `src/fees.ts` enthält die Gebührenberechnung (für OpenCode Go derzeit 0).
- Seitenstruktur: Kurzerklärung → Preise-Sektion mit **einer** Steuerleiste (Sortierung je Spalte, Preisbasis, Fähigkeiten-Filter, Training-Filter) und drei Tabellen in DOM-Reihenfolge: Haupt-Tabelle → Decision-Modelle (`#decision-models`, h3) → Embedding-Modelle (`#embedding-models`, h3); Untertabellen nur wenn nach Filtern nicht leer, Sortierung/Filter gelten für alle drei, Drag-to-Scroll `setupDragScroll` auf jedem `overflow-x-auto`-Container. Jede Modellzeile hat `id={modelAnchorId(m)}` (`#model-<slug>` aus Name + Tier, **nie** `m.id`) plus `AnchorLink` (`#` kopiert die volle URL) → Free-Models-Tabelle (neuestes oben, eigene unabhängige Fähigkeiten-Filter-Toggles) → Datenschutz-Tabelle (`PrivacyTable`: Sortierung Modell/Stufe, Default `tier:asc` = schlechteste Stufe oben; Badges `badge-error` Modelltraining / `badge-warning` Aufbewahrung > 0 Tage und „Kein ZDR“ (Daten aufbewahrt, Dauer unbekannt) / `badge-success` ZDR / `badge-ghost` keine Angabe; „≈“ = Familien-Fallback; „Gültig bis“-Spalte = `validUntil` oder „bis auf weiteres“) → Changelog (JSON-Events, i18n-Texte, Badges) → Impressum/Datenschutz.
- **Zusätzliche Route `/allowances/` (de: `/de/allowances/`):** `AllowancePage` vergleicht die modellbezogenen Monatslimits **aller** Pläne nebeneinander (Balken + Anfragen/Monat-Schätzung je Modell), Sortier-Plan per Tabs/`?allowancePlan=`; die Balkenfarbe kommt aus derselben `usageBadgeClass`/`usageBarClass`-Klassifikation wie die Preistabelle (100 % = `creditsMonthly` des jeweiligen Plans). Die 100 %-Erklärung im Intro wird **aus den Plan-Daten** gefüllt (`{goCredit}`/`{goPlusCredit}`/`{goTeamsCredit}`/`{teamsPrice}`), nicht hartkodiert. Einstieg über den Header-Button („Pläne vergleichen“/„Compare plans“, `btn-primary` mit `text-primary-content`), daneben der externe Verweis auf `ai-10-usd.all-the.rest`.
- **Peak-Anzeige ist datengetrieben:** `PeakIndicator`/`PriceTable` bekommen `peakRules` + optional `holidayCalendars` und rufen `src/config/peakPricing.ts` auf. Tooltip/Countdown/`nextTransition` berücksichtigen Feiertage (optional, bei uns inert) und `effectiveFrom`; der Wochentags-Scope wird aus `peak.days` **generiert** (`formatDayScope`/`formatDayList`), nicht hartkodiert. Share-Cards (`src/share.ts`, Solid-frei) leiten den Scope ebenfalls aus den Daten ab.
- Quellen-Links (Go, Zen, models.dev), RSS-Link (`releases.atom`) und der „Verfügbar seit“-Hinweis stehen ausschließlich im Footer (kein Quellen-Link im Free-Models-Header). Changelog-Badges sind richtungsabhängig: `badge-error` ↑/− = teurer/weniger, `badge-success` ↓/+ = billiger/mehr, neutral ≈ = `badge-ghost`.
- **Changelog-Anzeigereihenfolge = Erstellungsreihenfolge** aus `buildChanges` (`plan_added` → `model_added` → `model_removed` → `price_changed`/`usage_changed` → `capabilities_changed` → `privacy_changed` → `free_*`). Es gibt **keine** Umkehrung im Renderer. Wer die Reihenfolge ändern will, ändert sie in `buildChanges` — nicht im UI.
- **Der Sticky-Header darf Inhalt überlagern — das ist gewollt.** In den Element-Aufnahmen (`*-changelog.png`, `*-secN.png`) klebt er mittig über dem Text, weil der Screenshot zum Element scrollt und der Header `position: sticky` ist. Das ist **kein** Befund des Screenshot-Reviews und rechtfertigt keinen Anker-Test; es zählt nur, wenn es im Full-Page-PNG sichtbar bleibt. Seitenstruktur/Allowances-Details: `docs/agents/ui-seo.md`.

## CI/CD (`.github/workflows/price-tracker.yml`)

- Trigger (`price-tracker.yml`): `workflow_dispatch` (extern per Server-Cron via `scripts/install-cron.sh`: Mo–Fr alle 2h 06:00–20:00 MEZ/MESZ, Sa/So 06:00+14:00, plus 0–600s Zufallsdelay in `dispatch-cron.sh`) + Safety-Net-Cron (`schedule: "28 20 * * *"` = 20:28 UTC), `push` auf `main`, `pull_request` auf `main` (testet/scrapt/baut/smokt nur; Commit/Release/Sync/Deploy per Guards gesperrt).
- Pipeline: install (`--frozen-lockfile`) → `pnpm test` (**nur** `push`/`pull_request`) → `pnpm scrape` → `pnpm build` → `pnpm smoke` (bricht rot ab, bevor kaputte Bundles auf Pages landen) → Commit (CHANGELOG.json + data + src/data, `github-actions[bot]`, nur bei Änderungen, nie auf PR) → Release (`node scripts/ensure-release.mjs --all` → `gh release create`/`edit`, Tag = Eintrags-`id` → Watcher-Mail + RSS `releases.atom`) → Sync-Check (`node scripts/check-release-sync.mjs`, rot bei Divergenz) → `upload-pages-artifact` (dist) + `upload-artifact` (dist-Zip) → `deploy-pages`. Release-/Sync-/Pages-Schritte laufen nur außerhalb von PRs. Daneben `agent-gates.yml` (push/PR) + `automerge.yml` (`pull_request_target`, nur `dependabot[bot]`).
- `scripts/release-notes.mjs` rendert Changelog-Einträge als **rein englisches Markdown mit nur den Fakten** (Titel + Event-Liste — keine Links zu Site/RSS, kein Watch-Hinweis). `scripts/ensure-release.mjs` stellt **pro Changelog-Eintrag genau eine Release** sicher (Tag = Eintrags-`id`) und läuft bei jedem **Nicht-PR-Workflow-Lauf** (nicht nur bei `changed=true`): `--all` prüft alle Einträge, erstellt fehlende Releases nach (Backfill, `--latest=false` für alle außer dem neuesten Eintrag) und editiert bestehende nur bei geänderten Notizen. Da jeder Run einen eigenen Eintrag bekommt, entsteht pro 2h-Lauf ggf. eine eigene Release. **Manuelle Korrekturen an Release-Inhalten erfolgen direkt via `gh` CLI** (`gh release edit <tag> --notes …`), nie über das Script. **Ausnahme:** eine bewusste **Renderer-/Formatmigration**, die das Notiz-Rendering aller Einträge ändert, läuft über `node scripts/ensure-release.mjs --all` — dafür ist das Script gebaut. Danach **immer** `node scripts/check-release-sync.mjs` als Kontrolle, und die betroffenen Releases vorher/nachher diffen. Sync: `scripts/check-release-sync.mjs` vergleicht jeden Changelog-Eintrag mit seiner Release (Tag = `id`, Notizen) und meldet verwaiste Releases — bei Divergenz rot. **GitHub-Latenz:** alle `gh`-Aufrufe beider Skripte laufen über `scripts/gh.mjs` (60 s Timeout, Retry/Backoff nur bei transienten Fehlern); `release create` prüft vor dem Retry per `release view` mit derselben Replikations-Toleranz, ob das Release trotz Timeout schon existiert, und behandelt „tag already exists“ als Erfolg (Idempotenz); der Sync-Check fragt ein frisch angelegtes Release bei `null` mehrfach nach. Echte Divergenzen (fehlendes Release nach allen Versuchen, falsche Notizen, verwaiste Releases) bleiben weiterhin rot.
- Nach einem Daten-Commit (`changed=true`) wartet der Deploy-Job, bis Pages die neuen Daten serviert (Timeout → Dispatch-Abbruch/rot), und benachrichtigt dann `all-the-rest/ai-10-usd` per `repository_dispatch` (`event_type=source-updated`). Secret: `AI10USD_DISPATCH_TOKEN` (PAT mit `repo`-Scope bzw. fine-grained Contents read/write auf `ai-10-usd`, in **beiden** Tracker-Repos). Fehlt das Secret → Step übersprungen (grün); vorhanden → HTTP-Status prüfen, ≠ 2xx → **rot**. Fehlgeschlagenes `pnpm scrape` bricht ab (kein Commit/Deploy, rot).
- **Lokale Daten-Commits (Push statt CI-Commit):** Wird eine Datenänderung lokal committet und per Push auf `main` gebracht — statt vom CI-Job —, feuert der automatische Dispatch **nicht** (der Scrape im CI findet keine Diffs, `changed=false`, Notify-Step übersprungen). Das Vergleichs-Projekt dann manuell triggern:
  ```bash
  gh api -X POST repos/all-the-rest/ai-10-usd/dispatches --input - <<'EOF'
  {"event_type":"source-updated","client_payload":{"source":"all-the-rest/ocgo-price-tracker","sha":"<SHA>"}}
  EOF
  ```
  `<SHA>` = committeter Datenstand (z. B. `git rev-parse HEAD`). Verifikation: `gh run list -R all-the-rest/ai-10-usd` → neuer `repository_dispatch`-Lauf (`source-updated`) wird grün.
- **Datenvertrag mit `ai-10-usd`:** Der Consumer normalisiert über `scripts/normalize.mjs` (`normalizeOpenCodeData`) und akzeptiert **beide** Formate — Legacy (`monthlyCredit`/`monthlyCost`, `usage` als Skalar, `multiplier`/`effective*`) und das Plan-Format (`plans[]`, `usage`-Map). `ai-10-usd` wählt aus `plans` den **günstigsten** Plan (kleinstes `priceMonthly`, Gleichstand → zuerst gelistet), also „Go“ ($10), **nicht** „Go Plus“ ($40) — es ist eine $10-Seite. Bei einem Schema-Bruch hier zuerst `normalize.mjs` im Schwestern-Repo nachziehen, dann hier.
## SEO / Prerender & Sprachen (Kurzregeln, Details in `docs/agents/ui-seo.md`)

- **Pre-Rendering:** `pnpm build` = `tsc --noEmit && node scripts/prerender.mjs` (Client, dann SSR-Bundle `.ssr-build/`/`src/ssr-entry.tsx`, ersetzt leeren `#root`); Crawler ohne JS sehen alle Preise. `generateHydrationScript()` pro HTML in den `<head>` — ohne `window._$HY` scheitert `hydrate()` (Client `solid({ssr:true})` → `generate:"dom", hydratable:true`).
- **Subrouten:** `dist/index.html` (en) + `dist/de/index.html` (de), dazu `/allowances/` je Sprache; SSR rendert beide (`renderApp(lang)`), `base:"/"`; Erstrender = Pfad-Sprache, Gespeichertes/`?lang=`/Sortierung/Filter erst nach Hydration, URL dann kanonisieren. hreflang en/de/x-default, Canonical + `<html lang>` je Datei.
- **Build-Stempel:** `process.env.BUILD_STAMP` einmalig in `prerender.mjs` → `__BUILD_TIME_ISO__` (Client+SSR gleicher Footer-„Stand"; `src/buildInfo.ts`).
- **Head-SEO** in `prerender.mjs`: Title/Description/Canonical/`og:locale`, hreflang, RSS `releases.atom`, JSON-LD (`WebSite`+`ItemList`); `robots.txt` + `sitemap.xml` (beide Sprachen).
- **Tests:** `tests/seo.test.mjs` (skip ohne Build); `smoke.mjs` prüft `/`, `/de/`, `/allowances/`×2, `robots.txt`, `sitemap.xml`, `<h1>`, JSON-LD, Markup in `#root` — Post-Build-Absicherung, da `pnpm test` in CI vor dem Build läuft.

## Tests

- `pnpm test` = Scraper-Unit-Tests (`tests/scrape.test.mjs`), E2E-Sortier-Test (`tests/sorting.test.mjs`,
  echte `PriceTable` per SolidJS-SSR), Peak-Auswertungs-Test (`tests/peak.test.mjs`: `isPeakAt`/`nextTransition`
  + Footer-Zeile per SolidJS-SSR, eigener Build in `tests/.ssr-peak/`, gitignored) und Share-Vertrags-Test
  (`tests/share.test.mjs`: `share.ts` ↔ `weighted.ts` laufen durch denselben Vite-SSR-Build — ein fehlender
  Export bricht den Build und damit den Test rot ab, statt erst im Browser aufzufallen).
- Weitere `pnpm test`-Suites: `allowance`, `allowance-page`, `plans`, `headings`, `og`, `seo`, `gh-retry`, `release-notes`, `release-sync` (`.test.mjs`; Inventar/Details: `docs/agents/ui-seo.md`).
- **Keine Zahlen-Pins auf generierte Daten** (gilt für alle Tests, auch die Schwestern-Repos): eine feste Zahl gegen `data/latest.json` oder einen anderen generierten Datensatz ist per Definition flüchtig — der Katalog wächst und schrumpft an der Quelle. Stattdessen Struktur-Invarianten: nicht leer, Pflichtfelder vorhanden, Fremdschlüssel stimmen, Schema-Parse läuft durch. Zahlen gegen **Fixtures** (`tests/fixtures/*.html`, `tests/fixtures/go-models.json`) und Changelog-EVENT-Logik (der Test baut die Eingabe selbst und zählt Ereignisse) sind davon **nicht** betroffen und bleiben. Die Abdeckung gegen leere Kataloge gehört ins Scrape-Skript (`assertNonEmptyCatalog`), nicht in den Test.
- Scraper-Tests (`tests/scrape.test.mjs`) decken Wochentags-Scope de+en,
  Wochenend- und Feiertags-Auszug, Parser-Fehlerfälle sowie die Invarianten aus
  `PeakRuleSchema`, `HolidayCalendarSchema` und `SnapshotSchema` in
  `scripts/scrape.mjs` ab — inklusive des **Fehlens** der Feiertagsdaten
  (Quelle nennt keine).
- Der Sortier-Test baut die echte `PriceTable`-Komponente per SolidJS-SSR (`tests/ssr-entry.tsx`, Vite-Build in `tests/.ssr/`, gitignored) und prüft für jede Preisbasis (`list`/`full`/`paid`) × Preisspalte (`input`/`output`/`cachedRead`/`cachedWrite`/`cost`) × Richtung, dass die gerenderte Reihenfolge exakt der Reihenfolge der **angezeigten** Werte (`fieldPrice`/`requestCost`) entspricht — nicht dem rohen Listenpreis.
- **Screenshot-Tests sind permanent:** neue UI-Features (insb. Share-Cards) bekommen Playwright-Tests in
  `tests/screenshots/` (Suite `playwright.screenshots.config.ts`, `pnpm test:screenshots`) — alle Size-Varianten
  + Mobile + beide Sprachen (de/en). Keine Einmal-Screenshots: die Tests bleiben im Repo und müssen bei jeder
  Umsetzung grün laufen.

## Verifikation

Der unabhängige Verifikator prüft in diesem Repo:

- `pnpm scrape` (exit 0, korrekte Daten — **vor Commit verpflichtend**), `pnpm test` grün, `pnpm build` grün,
  `dist/` enthält `data/latest.json` + `CNAME`, Workflow-YAML valide,
  `pnpm preview` liefert 200 und der JSON-Endpunkt `/data/latest.json` antwortet (alle Modelle mit `privacy`).
- **aktuelle Tool-Versionen**: `pnpm outdated` ohne ungewollte Abweichungen, Node ≥22, pnpm aus `packageManager`.

**Visuelle Verifikation (Pflicht bei UI-Änderungen, Skill `ui-review`):**
`pnpm test:screenshots` (eigene Config auf Port 5177, gateet nie CI) → PNGs unter
`test-results/ui-screenshots/<state>/<viewport>/`, Full-Page **plus** `-secN`-Abschnitte
(eine Seite >2000 px wird im Full-Page-PNG downskkaliert und unterhalb des Folds unlesbar).
Analyse selbst in Batches (≤10 Bilder, nach Zustand → Viewport → Route) gegen die
Checkliste des Skills; unsichere Befunde (Hairline-Borders, 8-px-Gaps, unlesbare
Downscale-Regionen) liest das Modell **erneut selbst** mit einer konkreten Frage nach
(Skill `ui-review`: re-read, do not guess) statt zu raten — es gibt keinen
Vision-Subagenten mehr, und der Report wird nicht mit unsicheren Befunden gefüllt.
Findings-Report mit `Severity | File:Line | Screenshot | Finding | Suggested fix`;
`critical`/`high` blockieren die Freigabe. Zusätzlich `pnpm test:contrast` — die
automatisierte WCAG-AA-Matrix über alle daisyUI-Badge-/Alert-Kombinationen in
hell **und** dunkel; Failures sind blockierend wie `critical`/`high`. Nach einem Fix
nur die betroffenen Routen neu schießen (`--grep`) und alt vs. neu vergleichen.

**Manuelle Abnahme vor Push:** Bei größeren UI-Änderungen `pnpm build` + `pnpm preview`
starten (produktionsnahes Prerender, beide Sprachen, `?plan=`/`?basis=`/`?lang=`/`?theme=`
funktionieren) und **vor** Commit/Push abnehmen lassen. Kein Push ohne Abnahme.

## Delegation & Parallelisierung (Subagenten)

Rollen, Delegation und Verify-Läufe: Orchestrator delegiert, Implementierung und Verifikation laufen in
**getrennten** Subagenten, jeder Subagent bekommt eine in sich geschlossene Aufgabenbeschreibung,
kleine Edits macht der Orchestrator direkt.

- **Entscheidungen werden IMMER als interaktive Frage gestellt** (Tool `question`), nie als Frage im Fließtext:
  echte Wahlmöglichkeiten (Alternative ja/nein, Datenmodell, Event-Form, Abbruch-vs-weiter) mit einer Empfehlung
  als erster Option, Varianten in einem Satz begründet.
- **Jede so getroffene Entscheidung wird in `docs/decisions.md` festgehalten** (Kurzfassung mit Begründung, plus Abschnitt „Verworfen“ für zurückgezogene Ansätze, damit sie nicht erneut implementiert werden); offene Punkte werden als GitHub-Issues angelegt. Regeln, die daraus folgen, gehören nach `AGENTS.md`; Begründung und Historie nicht. Nie nur im Chat. Die global in `~/.config/opencode/AGENTS.md` genannte `AGENTS.todo.md` ersetzt in diesem Repo `docs/decisions.md` + Issues.

## Schwester-Projekte (Git-Remotes)

Tracker-Familie (alle unter `all-the-rest/`): `ocgo-price-tracker` (dieses Repo, `origin`),
`ai-10-usd`, `cc-price-tracker`, `provider-plans` (als gleichnamige Remotes eingebunden).

```bash
git remote add ai-10-usd https://github.com/all-the-rest/ai-10-usd.git
git remote add cc-price-tracker https://github.com/all-the-rest/cc-price-tracker.git
git remote add provider-plans https://github.com/all-the-rest/provider-plans.git
```

Vergleichen (read-only, `origin` bleibt unberührt):

```bash
git fetch ai-10-usd main --dry-run
git log --oneline origin/main..ai-10-usd/main --no-decorate | head
```

## Gates

Regeln dieser Ebene. Was nur ein Verzeichnis betrifft, gehört in die
`AGENTS.md` **dieses** Verzeichnisses — sie wird geladen, wenn eine Datei
daraus gelesen wird.

Ein Plan in `docs/plans/` beginnt mit `**Status:** Plan | In Arbeit | Done |
Empfehlung, nicht implementiert`.

Die kanonischen Agent-Regeln laufen über `ratchet` (Preset `agent-rules`):
`ratchet check` vor jedem Commit und in der CI.

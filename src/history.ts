// Ableitung des Preis-/Allowance-Verlaufs aus `data/history.json`.
//
// Reine Funktionen, Solid-frei und ohne importierte Daten: `scripts/prerender.mjs`
// ruft sie einmal pro Build über den SSR-Bundle auf, `vite.config.ts` bedient
// damit den Dev-Middleware-Endpunkt, und die Tests bauen dieses Modul isoliert.
// Die 6,6 MB History werden NIE in den Client gebündelt.
import type { Plan, PriceData } from "./types";

/** Eine Modellzeile in einem History-Snapshot (heterogenes Legacy-Schema). */
export interface HistoryModelRow {
  name: string;
  tier?: string | null;
  type?: string | null;
  input?: number | null;
  output?: number | null;
  cachedRead?: number | null;
  cachedWrite?: number | null;
  /** Legacy: Skalar (alte Snapshots) oder Plan-Map (neue Snapshots). */
  usage?: number | Record<string, number | null> | null;
}

/** Ein Snapshot der History — nur die für den Verlauf relevanten Felder. */
export interface HistorySnapshot {
  fetchedAt: string;
  models?: HistoryModelRow[];
  plans?: Plan[];
  /** Legacy-Top-Level-Guthaben (vor `plans[]`). */
  monthlyCredit?: number | null;
  monthlyCost?: number | null;
}

export interface HistoryFile {
  snapshots?: HistorySnapshot[];
}

/** Normalisierte Modell-Identität: Anzeigename + Tier + stabiler Schlüssel/Slug. */
export interface HistoryIdentity {
  name: string;
  tier: string | null;
  key: string;
  slug: string;
}

/** Ein Tagespunkt eines Modells (Daily-Dedupe: letzter Snapshot des UTC-Tages). */
export interface HistoryPoint {
  /** ISO-Zeitstempel des Snapshots, der den Tageswert liefert. */
  at: string;
  /** UTC-Kalendertag (`YYYY-MM-DD`). */
  day: string;
  input: number | null;
  output: number | null;
  cachedRead: number | null;
  cachedWrite: number | null;
  /**
   * Plan-Id → Nutzung. Vorhandener Schlüssel mit `null` = unbegrenzt;
   * fehlender Schlüssel = für diesen Tag/Plan keine Angabe (Lücke, nicht 0).
   */
  usage: Record<string, number | null>;
  /** Plan-Id → `creditsMonthly` zum Zeitpunkt des Snapshots (100 %-Referenz). */
  credits: Record<string, number>;
}

export interface HistoryPlanInfo {
  id: string;
  name: string;
  creditsMonthly: number | null;
}

/** Vollständige Serie eines normalisierten Modells (eingebettet auf der Detailseite). */
export interface HistoryModelSeries {
  slug: string;
  name: string;
  tier: string | null;
  /** Roh-Schreibweisen, die zu dieser Identität gruppiert wurden. */
  variants: string[];
  firstSeen: string;
  lastSeen: string;
  /** Roh-Snapshots, in denen das Modell vorkommt (vor Daily-Dedupe). */
  snapshotCount: number;
  /** Modell ist im aktuellen Katalog (`data/latest.json`). */
  current: boolean;
  type: string | null;
  plans: HistoryPlanInfo[];
  points: HistoryPoint[];
}

/** Kompakter Index-Eintrag für die Übersicht (klein genug für den Client). */
export interface HistoryIndexEntry {
  slug: string;
  name: string;
  tier: string | null;
  firstSeen: string;
  lastSeen: string;
  snapshotCount: number;
  current: boolean;
  variantCount: number;
  type: string | null;
}

export interface HistoryDataset {
  index: HistoryIndexEntry[];
  models: Record<string, HistoryModelSeries>;
  firstSeen: string | null;
  lastSeen: string | null;
  snapshots: number;
}

// ---------------------------------------------------------------------------
// Einbettung / DOM-Brücke
// ---------------------------------------------------------------------------

/** `<script type="application/json">`-IDs; SSR schreibt die Daten, der Client liest sie. */
export const HISTORY_INDEX_SCRIPT_ID = "history-index";
export const HISTORY_MODEL_SCRIPT_ID = "history-series";
/** Dev-only-Endpunkt (Vite-Middleware), im Build per `import.meta.env.DEV` entfernt. */
export const HISTORY_DEV_ENDPOINT = "/__history/";

/**
 * JSON für die Einbettung in ein `<script>`-Tag: `<`, `>` und `&` als
 * Unicode-Escapes, damit weder HTML-Parsing noch Solid-Text-Escaping das JSON
 * verändern (gültiges JSON bleibt es trotzdem).
 */
export function embeddedJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

/** Liest ein eingebettetes JSON-Script; im SSR/Node-Kontext immer `null`. */
export function readEmbeddedJson<T>(id: string): T | null {
  if (typeof document === "undefined") return null;
  const el = document.getElementById(id);
  if (!el) return null;
  try {
    return JSON.parse(el.textContent ?? "") as T;
  } catch {
    return null;
  }
}

/** Dev-only: lädt die abgeleiteten Daten vom Vite-Middleware-Endpunkt. */
export async function fetchDevJson<T>(path: string): Promise<T | null> {
  try {
    const res = await fetch(path);
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Normalisierung
// ---------------------------------------------------------------------------

/**
 * Entfernt Datums-/Build-Stempel (mind. 3-stellige Zahl als eigenes Token, z. B.
 * `1214` = 12.14) und befristete Rabatt-Marker (`50% off`) aus einem Modellnamen.
 * Konservativ: `V4`, `V4.1`, `K2.6`, `Hy3`, `GPT 5.6` bleiben unverändert (die
 * Zahlen sind keine eigenen Tokens bzw. kürzer als 3 Stellen). Peak/Off-Peak,
 * Fast, Free, Contributor, Preview und Tier-Angaben bleiben Teil der Identität.
 */
export function normalizeHistoryName(name: string): string {
  return String(name ?? "")
    .replace(/(^|\s)\d{3,}(?=\s|$)/g, "$1")
    .replace(/(^|\s)\d{1,3}%\s*off(?=\s|$)/gi, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

/** Wie `normalizeHistoryName`, aber für Tier-Angaben (`50% off` → kein Tier). */
export function normalizeHistoryTier(tier: string | null | undefined): string | null {
  if (tier === null || tier === undefined) return null;
  const out = String(tier)
    .replace(/(^|\s)\d{3,}(?=\s|$)/g, "$1")
    .replace(/(^|\s)\d{1,3}%\s*off(?=\s|$)/gi, "$1")
    .replace(/\s+/g, " ")
    .trim();
  return out === "" ? null : out;
}

/**
 * Stabiler URL-Slug aus normalisiertem Namen + Tier. Vergleichszeichen werden
 * wie in `modelAnchorId` kodiert (`≤` → `lte`, `>` → `gt`), damit
 * `≤ 200K tokens` und `> 200K tokens` verschiedene Seiten ergeben.
 */
export function historySlug(name: string, tier?: string | null): string {
  const raw = `${normalizeHistoryName(name)} ${normalizeHistoryTier(tier) ?? ""}`
    .replace(/≤/g, " lte ")
    .replace(/≥/g, " gte ")
    .replace(/</g, " lt ")
    .replace(/>/g, " gt ");
  return (
    raw
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "model"
  );
}

export function historyIdentity(name: string, tier?: string | null): HistoryIdentity {
  const n = normalizeHistoryName(name);
  const t = normalizeHistoryTier(tier);
  return { name: n, tier: t, key: `${n}\u0000${t ?? ""}`, slug: historySlug(n, t) };
}

/** Anzeige-Label einer Roh-Variante, z. B. `DeepSeek V4.1 Flash 1214 (Off-Peak)`. */
export function historyVariantLabel(name: string, tier?: string | null): string {
  const rawTier = tier === null || tier === undefined ? "" : String(tier).trim();
  return rawTier ? `${name} (${rawTier})` : name;
}

// ---------------------------------------------------------------------------
// Serien-Ableitung
// ---------------------------------------------------------------------------

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

const dayOf = (iso: string): string => String(iso ?? "").slice(0, 10);

interface GroupAcc {
  identity: HistoryIdentity;
  variants: Set<string>;
  firstSeen: string;
  lastSeen: string;
  snapshotCount: number;
  type: string | null;
  typeAt: string;
  planMeta: Map<string, { name: string; creditsMonthly: number | null; at: string }>;
  /** Ein Punkt je UTC-Tag; ein späterer Snapshot desselben Tages überschreibt. */
  dayPoints: Map<string, HistoryPoint>;
  points: HistoryPoint[];
}

/** Bevorzugt bei mehreren Roh-Zeilen einer Identität im selben Snapshot die kanonische Schreibweise. */
function preferRow(a: HistoryModelRow, b: HistoryModelRow, identity: HistoryIdentity): HistoryModelRow {
  const score = (r: HistoryModelRow): number => {
    const canonical = r.name === identity.name && normalizeHistoryTier(r.tier) === identity.tier;
    return (canonical ? 0 : 1000) + normalizeHistoryName(r.name).length;
  };
  const sa = score(a);
  const sb = score(b);
  if (sa !== sb) return sa < sb ? a : b;
  return historyVariantLabel(a.name, a.tier).localeCompare(historyVariantLabel(b.name, b.tier)) <= 0 ? a : b;
}

function creditsFor(snapshot: HistorySnapshot, planId: string): number | null {
  const plan = (snapshot.plans ?? []).find((p) => p.id === planId);
  if (plan) return num(plan.creditsMonthly);
  // Legacy-Snapshots ohne plans[]: das Top-Level-Guthaben galt für Go.
  if (planId === "go") return num(snapshot.monthlyCredit);
  return null;
}

function pointFrom(day: string, snapshot: HistorySnapshot, row: HistoryModelRow): HistoryPoint {
  const usage: Record<string, number | null> = {};
  const raw = row.usage;
  if (typeof raw === "number" || raw === null) {
    // Legacy-Skalar (auch die 12 Snapshots mit plans, aber ohne Plan-Map) → Go.
    usage.go = raw;
  } else if (raw && typeof raw === "object") {
    for (const [planId, value] of Object.entries(raw)) usage[planId] = num(value);
  }
  const credits: Record<string, number> = {};
  for (const planId of Object.keys(usage)) {
    const credit = creditsFor(snapshot, planId);
    if (credit !== null) credits[planId] = credit;
  }
  return {
    at: snapshot.fetchedAt,
    day,
    input: num(row.input),
    output: num(row.output),
    cachedRead: num(row.cachedRead),
    cachedWrite: num(row.cachedWrite),
    usage,
    credits,
  };
}

/** Ein leerer Tagespunkt (Modell an diesem Tag nicht im Katalog) bricht die Linien. */
function emptyPoint(day: string): HistoryPoint {
  return {
    at: `${day}T00:00:00.000Z`,
    day,
    input: null,
    output: null,
    cachedRead: null,
    cachedWrite: null,
    usage: {},
    credits: {},
  };
}

const hasPrice = (p: HistoryPoint): boolean =>
  p.input !== null || p.output !== null || p.cachedRead !== null || p.cachedWrite !== null;

/**
 * Leitet aus allen Snapshots den Modell-Index und je normalisiertem Modell die
 * komplette Serie ab. Jede Identität, die je vorkam, bleibt erhalten; Punkte
 * werden pro Modell und UTC-Tag dedupliziert (Tages-Schlusskurs), nicht global
 * über alle Modelle (ein Modell kann am selben Tag vor einem anderen verschwinden).
 */
export function buildHistoryDataset(history: HistoryFile, latest?: PriceData | null): HistoryDataset {
  const snapshots = [...(history.snapshots ?? [])]
    .filter((s) => s && typeof s.fetchedAt === "string" && Array.isArray(s.models))
    .sort((a, b) => a.fetchedAt.localeCompare(b.fetchedAt));

  // Einmal berechnen: der synthetische latest-Punkt und die Tagesachse müssen
  // denselben Tag sehen, sonst fiele die Zeile aus der Achse (leere Serie).
  const latestAt = latest ? (latest.fetchedAt ?? new Date().toISOString()) : null;
  const allDays = new Set(snapshots.map((s) => dayOf(s.fetchedAt)));
  if (latestAt) allDays.add(dayOf(latestAt));
  const days = [...allDays].sort((a, b) => a.localeCompare(b));

  const latestKeys = new Set((latest?.models ?? []).map((m) => historyIdentity(m.name, m.tier).key));
  const groups = new Map<string, GroupAcc>();
  const seenKeys = new Set<string>();

  const addRow = (at: string, snapshot: HistorySnapshot, row: HistoryModelRow): void => {
    const identity = historyIdentity(row.name, row.tier);
    seenKeys.add(identity.key);
    let acc = groups.get(identity.key);
    if (!acc) {
      acc = {
        identity,
        variants: new Set(),
        firstSeen: at,
        lastSeen: at,
        snapshotCount: 0,
        type: null,
        typeAt: "",
        planMeta: new Map(),
        dayPoints: new Map(),
        points: [],
      };
      groups.set(identity.key, acc);
    }
    acc.variants.add(historyVariantLabel(row.name, row.tier));
    if (at < acc.firstSeen) acc.firstSeen = at;
    if (at > acc.lastSeen) acc.lastSeen = at;
    acc.snapshotCount += 1;
    if (row.type && at >= acc.typeAt) {
      acc.type = row.type;
      acc.typeAt = at;
    }
    // Plan-Metadaten aus diesem Snapshot (Name/Guthaben können sich historisch ändern).
    for (const plan of snapshot.plans ?? []) {
      const prev = acc.planMeta.get(plan.id);
      if (!prev || at >= prev.at) {
        acc.planMeta.set(plan.id, { name: plan.name, creditsMonthly: num(plan.creditsMonthly), at });
      }
    }
    // Tages-Schlusskurs: ein späterer Snapshot desselben Tages überschreibt.
    acc.dayPoints.set(dayOf(at), pointFrom(dayOf(at), snapshot, row));
  };

  for (const snapshot of snapshots) {
    // Pro Snapshot nur eine Roh-Zeile je Identität (kanonische Schreibweise bevorzugt).
    const rowsByKey = new Map<string, HistoryModelRow>();
    const variantsByKey = new Map<string, Set<string>>();
    for (const row of snapshot.models ?? []) {
      if (!row || typeof row.name !== "string") continue;
      const identity = historyIdentity(row.name, row.tier);
      const variants = variantsByKey.get(identity.key) ?? new Set<string>();
      variants.add(historyVariantLabel(row.name, row.tier));
      variantsByKey.set(identity.key, variants);
      const prev = rowsByKey.get(identity.key);
      rowsByKey.set(identity.key, prev ? preferRow(prev, row, identity) : row);
    }
    for (const [key, row] of rowsByKey) {
      addRow(snapshot.fetchedAt, snapshot, row);
      const acc = groups.get(key)!;
      for (const variant of variantsByKey.get(key) ?? []) acc.variants.add(variant);
    }
  }

  // Modelle aus latest.json, die (noch) in keinem History-Snapshot stehen,
  // ergänzen, damit die Übersicht den aktuellen Katalog nie verliert.
  if (latest) {
    const at = latestAt ?? latest.fetchedAt ?? new Date().toISOString();
    const synthetic: HistorySnapshot = { fetchedAt: at, models: [], plans: latest.plans, monthlyCredit: null };
    for (const m of latest.models ?? []) {
      const identity = historyIdentity(m.name, m.tier);
      if (seenKeys.has(identity.key)) continue;
      const row = { ...m, usage: m.usage } as unknown as HistoryModelRow;
      synthetic.models!.push(row);
      addRow(at, synthetic, row);
    }
  }

  // Lücken zwischen erstem und letztem Auftreten als leere Punkte auffüllen,
  // damit eine Entfernung/Wiederkehr die Linie bricht statt sie zu verbinden.
  for (const acc of groups.values()) {
    const start = dayOf(acc.firstSeen);
    const end = dayOf(acc.lastSeen);
    acc.points = days
      .filter((day) => day >= start && day <= end)
      .map((day) => acc.dayPoints.get(day) ?? emptyPoint(day));
  }

  // Slug-Eindeutigkeit ist eine harte Build-Invariante: ein Slug ist die URL
  // der Detailseite und muss eine Identität eindeutig adressieren.
  const slugOwner = new Map<string, string>();
  for (const acc of groups.values()) {
    const prev = slugOwner.get(acc.identity.slug);
    if (prev !== undefined && prev !== acc.identity.key) {
      throw new Error(`history slug collision: "${acc.identity.slug}" for ${prev} and ${acc.identity.key}`);
    }
    slugOwner.set(acc.identity.slug, acc.identity.key);
  }

  const models: Record<string, HistoryModelSeries> = {};
  for (const acc of groups.values()) {
    // Pläne aus den Punkten (inkl. Legacy-Go ohne plans[]) und Metadaten.
    const planIds = new Set<string>();
    for (const p of acc.points) {
      for (const id of Object.keys(p.usage)) planIds.add(id);
      for (const id of Object.keys(p.credits)) planIds.add(id);
    }
    const plans: HistoryPlanInfo[] = [...planIds]
      .map((id) => {
        const meta = acc.planMeta.get(id);
        const lastCredit = [...acc.points].reverse().find((p) => p.credits[id] !== undefined)?.credits[id];
        return { id, name: meta?.name ?? (id === "go" ? "Go" : id), creditsMonthly: meta?.creditsMonthly ?? lastCredit ?? null };
      })
      .sort((a, b) => a.id.localeCompare(b.id));
    models[acc.identity.slug] = {
      slug: acc.identity.slug,
      name: acc.identity.name,
      tier: acc.identity.tier,
      variants: [...acc.variants].sort((a, b) => a.localeCompare(b)),
      firstSeen: acc.firstSeen,
      lastSeen: acc.lastSeen,
      snapshotCount: acc.snapshotCount,
      current: latestKeys.has(acc.identity.key),
      type: acc.type,
      plans,
      points: acc.points,
    };
  }

  const index: HistoryIndexEntry[] = Object.values(models)
    .map((m) => ({
      slug: m.slug,
      name: m.name,
      tier: m.tier,
      firstSeen: m.firstSeen,
      lastSeen: m.lastSeen,
      snapshotCount: m.snapshotCount,
      current: m.current,
      variantCount: m.variants.length,
      type: m.type,
    }))
    .sort((a, b) => {
      if (a.current !== b.current) return a.current ? -1 : 1;
      if (!a.current) {
        const byLast = b.lastSeen.localeCompare(a.lastSeen);
        if (byLast !== 0) return byLast;
      }
      return a.name.localeCompare(b.name) || (a.tier ?? "").localeCompare(b.tier ?? "");
    });

  return {
    index,
    models,
    firstSeen: days[0] ?? null,
    lastSeen: days[days.length - 1] ?? null,
    snapshots: snapshots.length,
  };
}

/** `true`, wenn ein Punkt mindestens einen Preiswert trägt (für Chart-Auswahl). */
export function hasPriceValue(points: HistoryPoint[], field: "input" | "output" | "cachedRead" | "cachedWrite"): boolean {
  return points.some((p) => p[field] !== null);
}

/** Letzter nicht-null Preiswert einer Serie (Anzeige „letzter Wert“). */
export function lastPriceValue(points: HistoryPoint[], field: "input" | "output" | "cachedRead" | "cachedWrite"): number | null {
  for (let i = points.length - 1; i >= 0; i--) {
    if (points[i][field] !== null) return points[i][field];
  }
  return null;
}



/** Letzte explizite Beobachtung: endlicher Wert oder eigene Anzeige (z. B. unbegrenzt), keine Lücke. */
export function lastObservedPoint<T extends { value: number | null; display?: string }>(points: readonly T[]): T | null {
  for (let i = points.length - 1; i >= 0; i--) {
    const point = points[i];
    if (point && (point.value !== null || point.display !== undefined)) return point;
  }
  return null;
}

export function fmt(n: number | null | undefined): string {
  if (n === null || n === undefined || Number.isNaN(n)) return "–";
  if (n >= 1) return "$" + n.toFixed(2);
  const s = n.toFixed(6);
  return "$" + s.replace(/0+$/, "").replace(/\.$/, "");
}

/**
 * Ersetzt die dynamischen Platzhalter `{credit}`/`{cost}` (mit `$`) sowie
 * `{creditNum}`/`{costNum}` (nackte Zahlen) in i18n-Texten durch die tatsächlich
 * gefetchten Monatsguthaben/-preis-Werte.
 */
export function fmtPricing(tpl: string, credit: number | null, cost: number): string {
  return tpl
    .replaceAll("{credit}", credit === null ? "–" : "$" + credit)
    .replaceAll("{cost}", "$" + cost)
    .replaceAll("{creditNum}", credit === null ? "–" : String(credit))
    .replaceAll("{costNum}", String(cost));
}

/**
 * Formatierung eines Kontextfensters (Tokens) — K/M-Suffix für große Werte,
 * Spiegelbild zu cc-price-tracker. null/NaN → "–".
 */
export function fmtContextWindow(n: number | null): string {
  if (n === null || n === undefined || Number.isNaN(n)) return "–";
  if (n >= 1_000_000) {
    const v = n / 1_000_000;
    return `${v >= 10 ? Math.round(v) : Math.round(v * 10) / 10}M`;
  }
  if (n >= 1000) {
    const v = n / 1000;
    return `${v >= 10 ? Math.round(v) : Math.round(v * 10) / 10}K`;
  }
  return String(n);
}

/**
 * Anker-ID einer Modellzeile für Permalinks (`#model-<slug>`).
 * Basis ist der stabile Modell-Schlüssel (Name + Tier), nicht `m.id`:
 * die OpenCode-Modell-ID fehlt bei Decision-/Embedding-Modellen.
 * Vergleichszeichen werden vor dem Sluggen kodiert, damit
 * "≤ 272K tokens" und "> 272K tokens" verschiedene Anker ergeben.
 */
export function modelAnchorId(m: { name: string; tier?: string | null }): string {
  const key = (m.tier ? `${m.name} ${m.tier}` : m.name)
    .replace(/≤/g, " lte ")
    .replace(/≥/g, " gte ")
    .replace(/</g, " lt ")
    .replace(/>/g, " gt ")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `model-${key}`;
}

export function fmtDate(iso: string, lang: "de" | "en"): string {
  const d = new Date(iso);
  return new Intl.DateTimeFormat(lang === "de" ? "de-DE" : "en-US", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "UTC",
  }).format(d);
}

export function fmtDateOnly(iso: string, lang: "de" | "en"): string {
  const d = new Date(iso);
  return new Intl.DateTimeFormat(lang === "de" ? "de-DE" : "en-US", {
    dateStyle: "medium",
    timeZone: "UTC",
  }).format(d);
}

export function formatModelName(id: string): string {
  return id
    .split("-")
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

/**
 * Anzeigename für ein kostenloses Zen-Modell: optionaler öffentlicher Name aus
 * models.dev (z. B. x-preview-f-free → „Ox Alpha Free“), sonst pretty-printed ID.
 */
export function formatFreeModelName(f: { id: string; name?: string }): string {
  return f.name ?? formatModelName(f.id);
}

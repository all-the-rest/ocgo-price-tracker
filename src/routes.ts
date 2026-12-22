import type { Lang } from "./i18n";

/**
 * Statische Routen der Seite. Jede Route wird beim Build für beide Sprachen
 * vorgerendert (`dist/…/index.html`); es gibt keinen Client-Router, die
 * Navigation läuft über normale Links und einen vollständigen Reload.
 */
export type PageRoute =
  | { page: "home" }
  | { page: "allowances" }
  | { page: "models" }
  | { page: "model"; slug: string };

/** Pfad ohne Sprachpräfix (englisches Original, z. B. `/models/deepseek-v4/`). */
export function routePath(route: PageRoute): string {
  switch (route.page) {
    case "allowances":
      return "/allowances/";
    case "models":
      return "/models/";
    case "model":
      return `/models/${encodeURIComponent(route.slug)}/`;
    default:
      return "/";
  }
}

/** Kanonischer Pfad inkl. Sprachpräfix (`/de` vor der englischen Route). */
export function pagePath(route: PageRoute, lang: Lang): string {
  const path = routePath(route);
  if (lang === "en") return path;
  return path === "/" ? "/de/" : `/de${path}`;
}

/**
 * Parst einen Pfad auf eine Route. `/de`-Präfix wird abgestreift; unbekannte
 * Pfade landen auf der Startseite. `/models/<slug>/` mit unbekanntem Slug
 * bleibt eine Model-Route — die Detailseite rendert dann ihren 404-Fallback.
 */
export function parsePagePath(pathname: string | null | undefined): PageRoute {
  const p = String(pathname ?? "/").replace(/^\/de(?=\/|$)/, "") || "/";
  if (/^\/allowances\/?$/.test(p)) return { page: "allowances" };
  if (/^\/models\/?$/.test(p)) return { page: "models" };
  const model = p.match(/^\/models\/([^/]+)\/?$/);
  if (model) {
    // Kaputte Prozent-Kodierung (`/models/%/`) darf die Seite nicht crashen;
    // der rohe Slug trifft dann einfach kein Modell → 404-Fallback.
    let slug = model[1];
    try {
      slug = decodeURIComponent(slug);
    } catch {
      // roh lassen
    }
    return { page: "model", slug };
  }
  return { page: "home" };
}

// Statisches Pre-Rendering der SPA (SEO).
//
// Ablauf:
//   1. Client-Build (Vite) → dist/ inkl. dist/data/latest.json
//   2. SSR-Build der App → .ssr-build/ (Solid `renderToString`)
//   3. History einmal ableiten (data/history.json → Index + Modell-Serien)
//   4. Für jede Route × Sprache das vorgerenderte Markup in `#root` einsetzen,
//      SEO-Head-Tags (hreflang, RSS, JSON-LD), Titel/Description/Canonical setzen
//      und dist/…/index.html schreiben.
//   5. robots.txt + sitemap.xml schreiben.
//
// Client und SSR teilen sich `BUILD_STAMP`, damit der Footer-„Stand“ und die
// Share-Card-Zeit hydration-stabil sind. Die 6.6 MB `history.json` landen nie
// im Client-Bundle: pro Detailseite wird nur die eigene Serie eingebettet.
import { build } from "vite";
import solid from "vite-plugin-solid";
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DIST = join(ROOT, "dist");
const SSR_OUT = join(ROOT, ".ssr-build");
const SITE = "https://ocgo-pricing.all-the.rest";
const REPO = "all-the-rest/ocgo-price-tracker";
const RSS = `https://github.com/${REPO}/releases.atom`;

process.env.BUILD_STAMP ??= new Date().toISOString();
const STAMP = process.env.BUILD_STAMP;

const data = JSON.parse(readFileSync(join(ROOT, "data", "latest.json"), "utf8"));
const historyRaw = JSON.parse(readFileSync(join(ROOT, "data", "history.json"), "utf8"));

const META = {
  en: {
    lang: "en",
    title: "OpenCode Go Pricing & Models (2026) — Credit Multiplier & Request Costs",
    description:
      "Live price tracker for OpenCode Go: all models with input/output/cached prices, the monthly credit multiplier and the cost per request — updated daily.",
    ogLocale: "en_US",
    canonical: `${SITE}/`,
  },
  de: {
    lang: "de",
    title: "OpenCode Go Preise & Modelle (2026) — Guthaben-Faktor & Kosten pro Anfrage",
    description:
      "Live-Preis-Tracker für OpenCode Go: alle Modelle mit Input-/Output-/Cache-Preisen, Guthaben-Faktor und Kosten pro Anfrage — täglich aktualisiert.",
    ogLocale: "de_DE",
    canonical: `${SITE}/de/`,
  },
};

/** Pfad ohne Sprachpräfix (für Canonical/hreflang/Sitemap). */
function routePath(route) {
  if (route.page === "allowances") return "allowances/";
  if (route.page === "models") return "models/";
  if (route.page === "model") return `models/${route.slug}/`;
  return "";
}

function canonicalFor(lang, route) {
  return `${SITE}/${lang === "de" ? "de/" : ""}${routePath(route)}`;
}

function pageMeta(lang, route, historyModel) {
  const base = META[lang];
  if (route.page === "allowances") {
    return {
      ...base,
      title: lang === "de" ? "Monatliche Modellnutzung — OpenCode Go" : "Monthly Model Allowances — OpenCode Go",
      description: lang === "de" ? "Monatliche Nutzungslimits und geschätzte Anfragen je Modell und OpenCode-Go-Abo vergleichen." : "Compare monthly model-specific usage caps and estimated requests across OpenCode Go plans.",
      canonical: canonicalFor(lang, route),
    };
  }
  if (route.page === "models") {
    return {
      ...base,
      title: lang === "de" ? "Modell-Verlauf & Preisentwicklung — OpenCode Go" : "Model History & Price Development — OpenCode Go",
      description:
        lang === "de"
          ? "Preis- und Allowance-Entwicklung aller aktuellen und historischen OpenCode-Go-Modelle aus den täglichen Snapshots."
          : "Price and allowance development of all current and historical OpenCode Go models from the daily snapshots.",
      canonical: canonicalFor(lang, route),
    };
  }
  if (route.page === "model" && historyModel) {
    const name = historyModel.tier ? `${historyModel.name} (${historyModel.tier})` : historyModel.name;
    return {
      ...base,
      title: lang === "de" ? `${name} Preisverlauf — OpenCode Go` : `${name} price history — OpenCode Go`,
      description:
        lang === "de"
          ? `Input-, Output- und Cache-Preise sowie monatliche Allowances von ${name} über die Zeit.`
          : `Input, output and cached prices plus monthly allowances of ${name} over time.`,
      canonical: canonicalFor(lang, route),
    };
  }
  return base;
}

function buildJsonLd(lang, route, meta, historyModel) {
  const name = lang === "de" ? "OpenCode Go Preis-Tracker" : "OpenCode Go Price Tracker";
  const website = {
    "@context": "https://schema.org",
    "@type": "WebSite",
    name: route.page === "home" ? name : `${name} · ${meta.title}`,
    url: meta.canonical,
    description: meta.description,
    inLanguage: lang,
  };
  if (route.page === "model" && historyModel) {
    return [website, {
      "@context": "https://schema.org",
      "@type": "Dataset",
      name: meta.title,
      description: meta.description,
      url: meta.canonical,
      inLanguage: lang,
      temporalCoverage: `${historyModel.firstSeen}/${historyModel.lastSeen}`,
    }];
  }
  if (route.page !== "home") return [website];
  const items = (data.models ?? []).map((m, i) => ({
    "@type": "ListItem",
    position: i + 1,
    name: m.name,
    // Kanonischer Abschnitt-Anker — Wert aus `src/headings.ts` (HEADING_IDS.prices).
    url: meta.canonical + "#prices",
  }));
  return [website, {
    "@context": "https://schema.org",
    "@type": "ItemList",
    name: lang === "de" ? "OpenCode Go Modelle" : "OpenCode Go models",
    itemListElement: items,
  }];
}

function seoHead(lang, route, meta, historyModel) {
  const en = canonicalFor("en", route);
  const de = canonicalFor("de", route);
  // `<` escapen, damit ein "</script>" in Daten das Tag nicht schließen kann.
  const jsonLd = JSON.stringify(buildJsonLd(lang, route, meta, historyModel)).replace(/</g, "\\u003c");
  return [
    `<link rel="alternate" hreflang="en" href="${en}" />`,
    `<link rel="alternate" hreflang="de" href="${de}" />`,
    `<link rel="alternate" hreflang="x-default" href="${en}" />`,
    `<link rel="alternate" type="application/rss+xml" title="Changelog (RSS)" href="${RSS}" />`,
    `<script type="application/ld+json">${jsonLd}</script>`,
  ].join("\n    ");
}

/** HTML-Text escapen (`<title>`): `&`, `<`, `>` reichen dort. */
function escapeHtmlText(value) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Attributwerte zusätzlich gegen das schließende `"` absichern. */
function escapeHtmlAttr(value) {
  return escapeHtmlText(value).replace(/"/g, "&quot;");
}

function setMeta(html, lang, meta) {
  let out = html
    .replace(/<html lang="[^"]*"/, `<html lang="${lang}"`)
    .replace(/<title>[\s\S]*?<\/title>/, `<title>${escapeHtmlText(meta.title)}</title>`);
  // Ersetzung per Funktion: der Wert darf nie als Replacement-Pattern
  // interpretiert werden (`$&`, `$1` …) und wird nur einmal escaped.
  const setContent = (attr, key, value) => {
    const re = new RegExp(`(<meta ${attr}="${key}" content=")[^"]*(")`);
    if (re.test(out)) out = out.replace(re, (_m, open, close) => open + escapeHtmlAttr(value) + close);
  };
  setContent("name", "description", meta.description);
  setContent("property", "og:locale", meta.ogLocale);
  setContent("property", "og:title", meta.title);
  setContent("property", "og:description", meta.description);
  setContent("property", "og:url", meta.canonical);
  setContent("name", "twitter:title", meta.title);
  setContent("name", "twitter:description", meta.description);
  out = out.replace(
    /(<link rel="canonical" href=")[^"]*(")/,
    (_m, open, close) => open + escapeHtmlAttr(meta.canonical) + close,
  );
  return out;
}

function writeRobots() {
  writeFileSync(
    join(DIST, "robots.txt"),
    `User-agent: *\nAllow: /\n\nSitemap: ${SITE}/sitemap.xml\n`,
  );
}

function writeSitemap(routes) {
  const body = routes
    .flatMap((route) => {
      const en = canonicalFor("en", route);
      const de = canonicalFor("de", route);
      return [en, de].map((loc) =>
        `  <url>\n    <loc>${loc}</loc>\n    <xhtml:link rel="alternate" hreflang="en" href="${en}" />` +
          `\n    <xhtml:link rel="alternate" hreflang="de" href="${de}" />` +
          `\n    <xhtml:link rel="alternate" hreflang="x-default" href="${en}" />\n  </url>`);
    })
    .join("\n");
  writeFileSync(
    join(DIST, "sitemap.xml"),
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
      `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n` +
      `${body}\n</urlset>\n`,
  );
}

async function main() {
  // 1) Client-Build (nutzt vite.config.ts, inkl. Data-/Share-Plugins).
  await build({ root: ROOT, logLevel: "info" });

  // 2) SSR-Build der kompletten App.
  rmSync(SSR_OUT, { recursive: true, force: true });
  await build({
    configFile: false,
    root: ROOT,
    logLevel: "error",
    define: { __BUILD_TIME_ISO__: JSON.stringify(STAMP) },
    plugins: [solid({ ssr: true, generate: "ssr" })],
    build: {
      ssr: "src/ssr-entry.tsx",
      outDir: SSR_OUT,
      emptyOutDir: true,
      copyPublicDir: false,
      minify: false,
      sourcemap: false,
    },
  });

  const entryFile = readdirSync(SSR_OUT).find((f) => /^ssr-entry\.m?js$/.test(f));
  if (!entryFile) throw new Error(`SSR-Einstieg nicht gefunden in ${SSR_OUT}`);
  const mod = await import(pathToFileURL(join(SSR_OUT, entryFile)).href);
  if (typeof mod.renderApp !== "function") {
    throw new Error("SSR-Bundle exportiert kein renderApp()");
  }
  if (typeof mod.buildHistoryDataset !== "function") {
    throw new Error("SSR-Bundle exportiert kein buildHistoryDataset()");
  }

  // 3) History genau einmal ableiten: Index (Übersicht) + Serie je Modell.
  const history = mod.buildHistoryDataset(historyRaw, data);

  const routes = [
    { page: "home" },
    { page: "allowances" },
    { page: "models" },
    ...history.index.map((entry) => ({ page: "model", slug: entry.slug })),
  ];

  const template = readFileSync(join(DIST, "index.html"), "utf8");
  const hydrationScript = mod.generateHydrationScript();

  const renderFile = (lang, route) => {
    const historyModel = route.page === "model" ? history.models[route.slug] ?? null : null;
    const meta = pageMeta(lang, route, historyModel);
    let html = setMeta(template, lang, meta);
    html = html.replace("</head>", `    ${hydrationScript}\n    ${seoHead(lang, route, meta, historyModel)}\n  </head>`);
    const body = mod.renderApp(META[lang].lang, {
      page: route,
      historyIndex: route.page === "models" ? history.index : undefined,
      historyModel,
    });
    if (!html.includes('<div id="root"></div>')) {
      throw new Error("index.html enthält keinen leeren #root-Container");
    }
    return html.replace('<div id="root"></div>', `<div id="root">${body}</div>`);
  };

  for (const route of routes) {
    for (const lang of ["en", "de"]) {
      const dir = join(DIST, lang === "de" ? "de" : "", routePath(route));
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "index.html"), renderFile(lang, route));
    }
  }

  writeRobots();
  writeSitemap(routes);

  rmSync(SSR_OUT, { recursive: true, force: true });

  const enBytes = readFileSync(join(DIST, "index.html"), "utf8").length;
  const deBytes = readFileSync(join(DIST, "de", "index.html"), "utf8").length;
  console.log(
    `[prerender] en=${enBytes}B de=${deBytes}B · ${routes.length} Routen × 2 Sprachen · ${history.index.length} Modelle (${history.index.filter((e) => e.current).length} aktuell) · robots.txt + sitemap.xml · Stand ${STAMP}`,
  );
}

main().catch((err) => {
  console.error(`[prerender] FEHLER: ${err instanceof Error ? err.stack : String(err)}`);
  process.exit(1);
});

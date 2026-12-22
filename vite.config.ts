import { defineConfig, type Plugin } from "vite";
import solid from "vite-plugin-solid";
import tailwindcss from "@tailwindcss/vite";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { buildHistoryDataset, HISTORY_DEV_ENDPOINT, type HistoryDataset } from "./src/history.ts";

// Dev-only: die Modell-Verlauf-Seiten lesen ihre abgeleiteten Daten sonst aus
// dem vorgerenderten HTML (JSON-Script). Im Dev-Server gibt es kein Prerender,
// deshalb liefert diese Middleware denselben Datensatz aus `data/history.json`.
// Im Build (`pnpm build`) ist sie via `apply: "serve"` nicht aktiv, und der
// Client-Fetch-Zweig wird über `import.meta.env.DEV` entfernt.
function historyDevApi(): Plugin {
  let dataset: HistoryDataset | null = null;
  const load = (): HistoryDataset => {
    if (dataset) return dataset;
    const history = JSON.parse(readFileSync(resolve(process.cwd(), "data/history.json"), "utf8"));
    const latest = JSON.parse(readFileSync(resolve(process.cwd(), "data/latest.json"), "utf8"));
    dataset = buildHistoryDataset(history, latest);
    return dataset;
  };
  return {
    name: "history-dev-api",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = (req.url ?? "").split("?")[0];
        if (!url.startsWith(HISTORY_DEV_ENDPOINT)) return next();
        try {
          const rest = decodeURIComponent(url.slice(HISTORY_DEV_ENDPOINT.length));
          const data = load();
          const payload = rest === "index.json" ? data.index : data.models[rest.replace(/\.json$/, "")];
          if (payload === undefined) {
            res.statusCode = 404;
            res.end("not found");
            return;
          }
          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify(payload));
        } catch (err) {
          res.statusCode = 500;
          res.end(err instanceof Error ? err.message : String(err));
        }
      });
    },
  };
}

// Einmaliger Build-Stempel für Client UND SSR. `scripts/prerender.mjs` setzt
// `BUILD_STAMP` vor beiden Builds; läuft Vite direkt (`pnpm dev`/Tests), wird
// ersatzweise der Startzeitpunkt verwendet.
const buildTimeIso = process.env.BUILD_STAMP ?? new Date().toISOString();

function stampFetchedAt(raw: string): string {
  const data = JSON.parse(raw);
  data.fetchedAt = buildTimeIso;
  return JSON.stringify(data, null, 2);
}

export default defineConfig({
  // Absolute Basis: die Sprach-Subroute `/de/` ist eine verschachtelte
  // HTML-Datei — relative `./assets/…`-Pfade würden dort brechen.
  base: "/",
  define: {
    __BUILD_TIME_ISO__: JSON.stringify(buildTimeIso),
  },
  plugins: [
    // `ssr: true` aktiviert für den CLIENT-Build die hydratationsfähige
    // DOM-Ausgabe (`generate: "dom", hydratable: true`) — Voraussetzung für
    // `hydrate()` im Browser. Für den SSR-Build (scripts/prerender.mjs) wird
    // derselbe Schalter verwendet, dort greift automatisch `generate: "ssr"`.
    solid({ ssr: true }),
    tailwindcss(),
    historyDevApi(),
    {
      name: "stamp-build-time",
      enforce: "pre",
      apply: "build",
      transform(code, id) {
        if (id.endsWith("data/latest.json")) {
          return stampFetchedAt(code);
        }
      },
    },
    {
      name: "copy-price-data",
      apply: "build",
      closeBundle() {
        mkdirSync("dist/data", { recursive: true });
        writeFileSync(
          "dist/data/latest.json",
          stampFetchedAt(readFileSync("data/latest.json", "utf8"))
        );
      },
    },
  ],
});

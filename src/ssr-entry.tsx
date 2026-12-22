import { generateHydrationScript, renderToString } from "solid-js/web";
import App from "./App";
import type { Lang } from "./i18n";
import type { PageRoute } from "./routes";
import type { HistoryIndexEntry, HistoryModelSeries } from "./history";
import { buildHistoryDataset } from "./history";

// `window._$HY` (Event-Delegation + Hydration-Runtime) muss im HTML stehen,
// bevor das Client-Bundle lädt — sonst scheitert `hydrate()` beim Start.
export { generateHydrationScript };

// Für `scripts/prerender.mjs`: die History-Ableitung läuft einmal pro Build im
// SSR-Kontext (die 6,6 MB werden nie Teil des Client-Bundles).
export { buildHistoryDataset };

export interface RenderOptions {
  page?: PageRoute;
  historyIndex?: HistoryIndexEntry[];
  historyModel?: HistoryModelSeries | null;
}

/**
 * Prerender-Einstieg (nur Build-Zeit, läuft in Node): rendert die komplette App
 * zu HTML, damit Crawler (und AI-Bots) ohne JS-Ausführung alle Inhalte sehen.
 *
 * Es wird pro Sprache und Route einmal gerendert. Der Client leitet die
 * Startsprache und -route synchron aus dem Pfadpräfix ab und wendet gespeicherte
 * Sprache/`?lang=…`, Sortierung und Filter erst NACH der Hydration an, damit
 * Server- und Client-Markup übereinstimmen (siehe `src/App.tsx`).
 */
export function renderApp(lang: Lang = "en", options: RenderOptions = {}): string {
  return renderToString(() => (
    <App
      initialLang={lang}
      initialPage={options.page}
      historyIndex={options.historyIndex}
      historyModel={options.historyModel}
    />
  ));
}

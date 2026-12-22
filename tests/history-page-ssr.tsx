import { renderToString } from "solid-js/web";
import ModelsOverview from "../src/components/ModelsOverview";
import ModelHistoryPage from "../src/components/ModelHistoryPage";
import { i18n, type Lang } from "../src/i18n";
import type { HistoryIndexEntry, HistoryModelSeries } from "../src/history";

export function renderOverview(index: HistoryIndexEntry[], lang: Lang = "en") {
  return renderToString(() => <ModelsOverview index={index} lang={lang} t={i18n[lang]} />);
}

export function renderModel(series: HistoryModelSeries | null, lang: Lang = "en", slug = "example") {
  return renderToString(() => <ModelHistoryPage slug={slug} series={series} lang={lang} t={i18n[lang]} />);
}

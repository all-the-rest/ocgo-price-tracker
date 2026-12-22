import { createSignal, For, onMount, Show } from "solid-js";
import type { Lang, Translation } from "../i18n";
import {
  embeddedJson,
  fetchDevJson,
  HISTORY_DEV_ENDPOINT,
  HISTORY_INDEX_SCRIPT_ID,
  readEmbeddedJson,
  type HistoryIndexEntry,
} from "../history";
import { pagePath } from "../routes";
import { fmtDateOnly } from "../util";

type Filter = "all" | "current" | "historical";

/**
 * Übersicht aller (auch historischer) Modelle. Der Index kommt beim Prerender
 * als Prop, im Browser aus dem eingebetteten JSON-Script (nie aus
 * `data/history.json` im Bundle); im Dev-Server liefert ihn die Vite-Middleware.
 */
export default function ModelsOverview(props: { index?: HistoryIndexEntry[]; lang: Lang; t: Translation }) {
  const embedded = () => props.index ?? readEmbeddedJson<HistoryIndexEntry[]>(HISTORY_INDEX_SCRIPT_ID) ?? [];
  const [devIndex, setDevIndex] = createSignal<HistoryIndexEntry[] | null>(null);
  const [filter, setFilter] = createSignal<Filter>("all");

  onMount(() => {
    // Nur im Dev-Server: dort gibt es kein vorgerendertes JSON.
    if (embedded().length === 0 && import.meta.env.DEV) {
      void fetchDevJson<HistoryIndexEntry[]>(`${HISTORY_DEV_ENDPOINT}index.json`).then((v) => setDevIndex(v));
    }
  });

  const index = () => (embedded().length > 0 ? embedded() : (devIndex() ?? []));
  const matches = (e: HistoryIndexEntry, f: Filter) => f === "all" || (f === "current" ? e.current : !e.current);
  const filtered = () => index().filter((e) => matches(e, filter()));
  const count = (f: Filter) => index().filter((e) => matches(e, f)).length;

  const filters = (): Array<{ id: Filter; label: string }> => [
    { id: "all", label: props.t.historyFilterAll },
    { id: "current", label: props.t.historyFilterCurrent },
    { id: "historical", label: props.t.historyFilterHistorical },
  ];

  return (
    <section class="space-y-6" aria-labelledby="history-title">
      <div>
        <h1 id="history-title" class="text-3xl font-bold">
          {props.t.historyTitle}
        </h1>
        <p class="mt-3 max-w-3xl text-base-content/70">{props.t.historyIntro}</p>
      </div>

      <div class="join" role="group" aria-label={props.t.historyTitle}>
        <For each={filters()}>
          {(f) => (
            <button
              type="button"
              class="btn join-item btn-sm"
              classList={{ "btn-active btn-primary text-primary-content": filter() === f.id }}
              aria-pressed={filter() === f.id}
              onClick={() => setFilter(f.id)}
            >
              {f.label} ({count(f.id)})
            </button>
          )}
        </For>
      </div>

      <Show
        when={filtered().length > 0}
        fallback={<p class="rounded-box border border-base-300 bg-base-200/40 p-6 text-center text-base-content/70">{props.t.historyEmpty}</p>}
      >
        <div class="max-w-full overflow-x-auto">
          <table class="table table-zebra table-sm" data-testid="history-overview-table">
            <thead>
              <tr>
                <th>{props.t.historyColModel}</th>
                <th>{props.t.historyColStatus}</th>
                <th>{props.t.historyColFirstSeen}</th>
                <th>{props.t.historyColLastSeen}</th>
                <th class="text-right">{props.t.historyColSnapshots}</th>
                <th class="text-right">{props.t.historyColVariants}</th>
              </tr>
            </thead>
            <tbody>
              <For each={filtered()}>
                {(e) => (
                  <tr data-slug={e.slug} data-current={e.current ? "1" : "0"}>
                    <td>
                      <a class="link link-hover font-medium" href={pagePath({ page: "model", slug: e.slug }, props.lang)}>
                        {e.name}
                        <Show when={e.tier}>
                          <span class="ml-1 text-xs font-normal text-base-content/60">({e.tier})</span>
                        </Show>
                      </a>
                      <Show when={e.type === "decision" || e.type === "embedding"}>
                        <span class="badge badge-xs badge-ghost ml-1">
                          {e.type === "decision" ? props.t.headingDecisionModels : props.t.headingEmbeddingModels}
                        </span>
                      </Show>
                    </td>
                    <td>
                      <span class={`badge badge-sm ${e.current ? "badge-success" : "badge-ghost"}`}>
                        {e.current ? props.t.historyStatusCurrent : props.t.historyStatusHistorical}
                      </span>
                    </td>
                    <td class="whitespace-nowrap text-sm">{fmtDateOnly(e.firstSeen, props.lang)}</td>
                    <td class="whitespace-nowrap text-sm">{fmtDateOnly(e.lastSeen, props.lang)}</td>
                    <td class="text-right tabular-nums">{e.snapshotCount}</td>
                    <td class="text-right tabular-nums">{e.variantCount}</td>
                  </tr>
                )}
              </For>
            </tbody>
          </table>
        </div>
      </Show>

      {/* Der Client liest denselben Index nach der Hydration aus diesem Script. */}
      <script type="application/json" id={HISTORY_INDEX_SCRIPT_ID} innerHTML={embeddedJson(index())} />
    </section>
  );
}

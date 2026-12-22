import { createEffect, createSignal, For, onMount, Show } from "solid-js";
import type { Lang, Translation } from "../i18n";
import type { Plan } from "../types";
import {
  embeddedJson,
  fetchDevJson,
  hasPriceValue,
  HISTORY_DEV_ENDPOINT,
  HISTORY_MODEL_SCRIPT_ID,
  lastPriceValue,
  readEmbeddedJson,
  type HistoryModelSeries,
} from "../history";
import { fmt, fmtDateOnly } from "../util";
import { pagePath } from "../routes";
import HistoryChart, { type ChartSeries } from "./HistoryChart";

const PLAN_PALETTE = ["text-primary", "text-secondary", "text-accent", "text-info", "text-warning", "text-success", "text-error"];

/** Stabile Farbe je Plan-Id (Go/Plus/Teams fest, Rest deterministisch aus der Id). */
function planColor(id: string): string {
  if (id === "go") return "text-primary";
  if (id === "go-plus") return "text-secondary";
  if (id === "go-teams") return "text-accent";
  let hash = 0;
  for (const ch of id) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return PLAN_PALETTE[hash % PLAN_PALETTE.length];
}

const PRICE_FIELDS = [
  { field: "input", key: "chartInput" },
  { field: "output", key: "chartOutput" },
  { field: "cachedRead", key: "chartCachedRead" },
  { field: "cachedWrite", key: "chartCachedWrite" },
] as const;

/**
 * Detailseite eines normalisierten Modells: Preis-Diagramme (Input, Output,
 * Cached Read/Write) und Allowance-Verlauf je Plan. Die Serie kommt beim
 * Prerender als Prop und im Browser aus dem eingebetteten JSON-Script.
 */
export default function ModelHistoryPage(props: {
  slug: string;
  series?: HistoryModelSeries | null;
  lang: Lang;
  t: Translation;
  plans?: Plan[];
}) {
  const embedded = () => props.series ?? readEmbeddedJson<HistoryModelSeries>(HISTORY_MODEL_SCRIPT_ID);
  const [devSeries, setDevSeries] = createSignal<HistoryModelSeries | null>(null);
  const [devState, setDevState] = createSignal<"idle" | "loading" | "missing">("idle");
  const [planFilter, setPlanFilter] = createSignal<string>("all");

  onMount(() => {
    // Nur im Dev-Server: dort gibt es kein vorgerendertes JSON.
    if (embedded() === null && import.meta.env.DEV) {
      setDevState("loading");
      void fetchDevJson<HistoryModelSeries>(`${HISTORY_DEV_ENDPOINT}${encodeURIComponent(props.slug)}.json`).then((v) => {
        if (v) {
          setDevSeries(v);
          setDevState("idle");
        } else {
          setDevState("missing");
        }
      });
    }
  });

  const series = () => embedded() ?? devSeries();
  const planName = (id: string, fallback: string) =>
    props.plans?.find((p) => p.id === id)?.name ?? fallback;

  // Client-Titel (Sprachwechsel/Dev); beim Prerender setzt ihn scripts/prerender.mjs.
  createEffect(() => {
    const s = series();
    if (s && typeof document !== "undefined") {
      const label = s.tier ? `${s.name} (${s.tier})` : s.name;
      document.title = props.t.modelDocumentTitle.replace("{model}", label);
    }
  });

  const priceCharts = () => {
    const s = series();
    if (!s) return [];
    return PRICE_FIELDS.filter(({ field }) => hasPriceValue(s.points, field)).map(({ field, key }) => ({
      field,
      title: props.t[key],
      last: lastPriceValue(s.points, field),
      series: [
        {
          id: field,
          label: props.t[key],
          color: "text-primary",
          points: s.points.map((p) => ({ at: p.at, value: p[field] })),
        },
      ] as ChartSeries[],
    }));
  };

  const planTabs = () => {
    const s = series();
    if (!s) return [];
    return s.plans.map((p) => ({ id: p.id, label: planName(p.id, p.name) }));
  };

  const visiblePlans = () => {
    const s = series();
    if (!s) return [];
    return planFilter() === "all" ? s.plans : s.plans.filter((p) => p.id === planFilter());
  };

  const allowanceSeries = (): ChartSeries[] => {
    const s = series();
    if (!s) return [];
    return visiblePlans().map((plan) => ({
      id: plan.id,
      label: planName(plan.id, plan.name),
      color: planColor(plan.id),
      step: true,
      points: s.points.map((p) => {
        const has = Object.prototype.hasOwnProperty.call(p.usage, plan.id);
        const value = has ? p.usage[plan.id] : null;
        return { at: p.at, value, display: !has ? props.t.chartNoValue : value === null ? props.t.chartUnlimited : `$${value}` };
      }),
    }));
  };

  const allowanceReferences = (): ChartSeries[] => {
    const s = series();
    if (!s) return [];
    return visiblePlans()
      .filter((plan) => s.points.some((p) => p.credits[plan.id] !== undefined))
      .map((plan) => ({
        id: `ref-${plan.id}`,
        label: `${planName(plan.id, plan.name)} · ${props.t.chartReference}`,
        color: planColor(plan.id),
        step: true,
        points: s.points.map((p) => ({ at: p.at, value: p.credits[plan.id] ?? null })),
      }));
  };

  const formatAllowance = (n: number) => `$${n}`;

  /** „No data“ wäre falsch, wenn die History nur unbegrenzte Nutzung belegt. */
  const allowanceEmptyText = () => {
    const s = series();
    if (!s) return undefined;
    const anyUnlimited = s.points.some((p) => Object.keys(p.usage).some((id) => p.usage[id] === null));
    return anyUnlimited ? props.t.allowanceUnlimited : undefined;
  };

  return (
    <section class="space-y-6" aria-labelledby="history-model-title">
      <Show
        when={series()}
        fallback={
          <Show
            when={devState() === "loading"}
            fallback={
              <div class="rounded-box border border-base-300 bg-base-200/40 p-6">
                <h1 id="history-model-title" class="text-2xl font-bold">
                  {props.t.historyDetailNotFound}
                </h1>
                <p class="mt-2 max-w-2xl text-base-content/70">{props.t.historyDetailNotFoundBody}</p>
                <a class="btn btn-primary btn-sm mt-4 text-primary-content" href={pagePath({ page: "models" }, props.lang)}>
                  {props.t.historyOpenOverview}
                </a>
              </div>
            }
          >
            <p class="text-base-content/70">{props.t.historyDetailLoading}</p>
          </Show>
        }
      >
        {(s) => (
          <>
            <div>
              <a class="link link-hover text-sm" href={pagePath({ page: "models" }, props.lang)}>
                ← {props.t.historyDetailBack}
              </a>
              <h1 id="history-model-title" class="mt-1 break-words text-3xl font-bold">
                {s().name}
                <Show when={s().tier}>
                  <span class="badge badge-sm ml-2 align-middle font-normal">{s().tier}</span>
                </Show>
              </h1>
              <div class="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-base-content/80">
                <span class={`badge badge-sm ${s().current ? "badge-success" : "badge-ghost"}`}>
                  {s().current ? props.t.historyStatusCurrent : props.t.historyStatusHistorical}
                </span>
                <span>
                  {props.t.historyDetailPeriod
                    .replace("{from}", fmtDateOnly(s().firstSeen, props.lang))
                    .replace("{to}", fmtDateOnly(s().lastSeen, props.lang))}
                </span>
                <span class="text-base-content/40" aria-hidden="true">
                  ·
                </span>
                <span>{props.t.historyDetailSnapshots.replace("{count}", String(s().snapshotCount))}</span>
              </div>
              <Show when={s().variants.length > 1}>
                <p class="mt-2 text-xs text-base-content/70">
                  {props.t.historyDetailVariants}:{" "}
                  <For each={s().variants}>
                    {(v, i) => (
                      <>
                        <Show when={i() > 0}>{", "}</Show>
                        <code class="rounded bg-base-200 px-1 py-0.5">{v}</code>
                      </>
                    )}
                  </For>
                </p>
              </Show>
            </div>

            <div class="grid gap-6 xl:grid-cols-2">
              <For each={priceCharts()}>
                {(chart) => (
                  <HistoryChart
                    title={chart.title}
                    unit={props.t.chartPriceUnit}
                    t={props.t}
                    series={chart.series}
                    format={fmt}
                    testId={`history-chart-${chart.field}`}
                  />
                )}
              </For>

              <div class="xl:col-span-2">
                <HistoryChart
                  title={props.t.chartAllowance}
                  unit={props.t.chartAllowanceUnit}
                  t={props.t}
                  series={allowanceSeries()}
                  references={allowanceReferences()}
                  format={formatAllowance}
                  testId="history-chart-allowance"
                  height={280}
                  emptyText={allowanceEmptyText()}
                  actions={
                    <div class="tabs tabs-box max-w-full overflow-x-auto" role="tablist" aria-label={props.t.chartPlanSelect} data-testid="history-plan-tabs">
                      <button
                        type="button"
                        role="tab"
                        class="tab text-base-content"
                        classList={{ "tab-active": planFilter() === "all" }}
                        aria-selected={planFilter() === "all"}
                        onClick={() => setPlanFilter("all")}
                      >
                        {props.t.chartPlanAll}
                      </button>
                      <For each={planTabs()}>
                        {(p) => (
                          <button
                            type="button"
                            role="tab"
                            class="tab text-base-content"
                            classList={{ "tab-active": planFilter() === p.id }}
                            aria-selected={planFilter() === p.id}
                            onClick={() => setPlanFilter(p.id)}
                          >
                            {p.label}
                          </button>
                        )}
                      </For>
                    </div>
                  }
                />
              </div>
            </div>

            {/* Der Client liest dieselbe Serie nach der Hydration aus diesem Script. */}
            <script type="application/json" id={HISTORY_MODEL_SCRIPT_ID} innerHTML={embeddedJson(s())} />
          </>
        )}
      </Show>
    </section>
  );
}

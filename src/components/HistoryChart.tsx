import { createMemo, createSignal, For, Show } from "solid-js";
import type { JSX } from "solid-js";
import type { Translation } from "../i18n";

/** Ein Datenpunkt einer Diagramm-Serie; `null` = keine Angabe (Lücke). */
export interface ChartPoint {
  at: string;
  value: number | null;
  /** Anzeige im Tooltip statt des Zahlenformats (z. B. `∞` für unbegrenzt). */
  display?: string;
}

export interface ChartSeries {
  id: string;
  label: string;
  /** Tailwind-Textfarbe, die Strich und Legende teilen (z. B. `text-primary`). */
  color: string;
  points: ChartPoint[];
  /** Treppenlinie (Allowance/Guthaben ändern sich sprunghaft). */
  step?: boolean;
}

export interface HistoryChartProps {
  title: string;
  unit: string;
  t: Translation;
  series: ChartSeries[];
  /** Gestrichelte Orientierungslinien (z. B. 100 %-Guthaben), gleiche Punktform. */
  references?: ChartSeries[];
  format: (n: number) => string;
  /** Test-ID des Diagramms für Playwright. */
  testId?: string;
  height?: number;
  /** Text, wenn keine endlichen Werte vorliegen (z. B. „Unbegrenzt“). */
  emptyText?: string;
  /** Optionale Steuerelemente (z. B. Plan-Tabs) rechts in der Kopfzeile. */
  actions?: JSX.Element;
}

const M = { top: 16, right: 16, bottom: 38, left: 66 };
const W = 680;
const TIP_W = 196;

const timeOf = (at: string): number => {
  const t = new Date(at).getTime();
  return Number.isFinite(t) ? t : 0;
};

const dayLabel = (at: string): string => String(at).slice(0, 10);

/** Kurzes Achsen-Label `MM-DD` (sprachneutral, hydration-stabil ohne Intl). */
const axisLabel = (at: string): string => String(at).slice(5, 10);

/** „Nice“ Obergrenze: 1/2/2.5/5/10 × 10^n. */
function niceMax(value: number): number {
  if (!(value > 0)) return 1;
  const pow = Math.pow(10, Math.floor(Math.log10(value)));
  const n = value / pow;
  const step = n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10;
  return step * pow;
}

function pathOf(
  points: ChartPoint[],
  xOf: (at: string) => number,
  yOf: (v: number) => number,
  step: boolean,
): string {
  let d = "";
  let pen = false;
  for (const p of points) {
    if (p.value === null) {
      pen = false;
      continue;
    }
    const x = xOf(p.at);
    const y = yOf(p.value);
    if (!pen) d += `M${x.toFixed(2)} ${y.toFixed(2)}`;
    else if (step) d += `H${x.toFixed(2)}V${y.toFixed(2)}`;
    else d += `L${x.toFixed(2)} ${y.toFixed(2)}`;
    pen = true;
  }
  return d;
}

/** Nur Punkte, an denen sich der Wert ändert (plus erster Wert) — hält das SVG klein. */
function changePoints(points: ChartPoint[]): ChartPoint[] {
  const out: ChartPoint[] = [];
  let prev: number | null = null;
  for (const p of points) {
    if (p.value === null) {
      prev = null;
      continue;
    }
    if (prev === null || Math.abs(p.value - prev) > 1e-12) out.push(p);
    prev = p.value;
  }
  return out;
}

function lastPoint(points: ChartPoint[]): ChartPoint | null {
  for (let i = points.length - 1; i >= 0; i--) {
    if (points[i].value !== null) return points[i];
  }
  return null;
}

/**
 * Handgeschriebenes Inline-SVG-Liniendiagramm (keine Chart-Lib, keine
 * CDN-Abhängigkeit). Wird beim Prerender vollständig gerendert (ohne JS lesbar)
 * und ist nach der Hydration interaktiv (Hover/Tap-Tooltip mit Crosshair).
 */
export default function HistoryChart(props: HistoryChartProps) {
  const [hoverTs, setHoverTs] = createSignal<number | null>(null);
  const H = () => props.height ?? 250;
  const plotW = () => W - M.left - M.right;
  const plotH = () => H() - M.top - M.bottom;

  const allSeries = () => [...props.series, ...(props.references ?? [])];

  const times = createMemo(() => {
    const set = new Set<number>();
    for (const s of allSeries()) for (const p of s.points) set.add(timeOf(p.at));
    return [...set].sort((a, b) => a - b);
  });

  const domain = createMemo(() => {
    const ts = times();
    const first = ts[0] ?? Date.UTC(2026, 0, 1);
    const last = ts[ts.length - 1] ?? first + 86_400_000;
    const t1 = last > first ? last : first + 86_400_000;
    let max = 0;
    for (const s of allSeries()) {
      for (const p of s.points) if (p.value !== null && p.value > max) max = p.value;
    }
    return { t0: first, t1, yMax: niceMax(max) };
  });

  const xOf = (at: string): number => {
    const { t0, t1 } = domain();
    const ratio = t1 === t0 ? 0 : (timeOf(at) - t0) / (t1 - t0);
    return M.left + Math.min(1, Math.max(0, ratio)) * plotW();
  };

  const yOf = (v: number): number => {
    const { yMax } = domain();
    return M.top + plotH() - (yMax === 0 ? 0 : v / yMax) * plotH();
  };

  const yTicks = createMemo(() => {
    const max = domain().yMax;
    return [0, 0.25, 0.5, 0.75, 1].map((f) => f * max);
  });

  const xTicks = createMemo(() => {
    const { t0, t1 } = domain();
    // Zeitproportionale Beschriftung (nicht indexbasiert): die Punkte sind
    // unregelmäßig verteilt, die Achse soll den Zeitraum abbilden.
    return [0, 1 / 3, 2 / 3, 1].map((f) => new Date(t0 + f * (t1 - t0)).toISOString());
  });

  const pointsByTime = (s: ChartSeries): Map<number, ChartPoint> =>
    new Map(s.points.map((p) => [timeOf(p.at), p]));

  const nearestTime = (ts: number): number | null => {
    const list = times();
    if (list.length === 0) return null;
    let best = list[0];
    for (const t of list) if (Math.abs(t - ts) < Math.abs(best - ts)) best = t;
    return best;
  };

  const onPointer = (e: PointerEvent) => {
    const svg = (e.currentTarget as SVGRectElement).ownerSVGElement;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    if (rect.width === 0) return;
    const x = ((e.clientX - rect.left) / rect.width) * W;
    const ratio = Math.min(1, Math.max(0, (x - M.left) / plotW()));
    const { t0, t1 } = domain();
    setHoverTs(nearestTime(t0 + ratio * (t1 - t0)));
  };

  const tipLines = createMemo(() => {
    const ts = hoverTs();
    if (ts === null) return [];
    const lines: Array<{ label: string; value: string; color: string }> = [];
    for (const s of props.series) {
      const p = pointsByTime(s).get(ts);
      if (!p) continue;
      lines.push({
        label: s.label,
        value: p.display ?? (p.value === null ? props.t.chartNoValue : props.format(p.value)),
        color: s.color,
      });
    }
    return lines;
  });

  const tipX = () => {
    const ts = hoverTs();
    if (ts === null) return M.left;
    const at = new Date(ts).toISOString();
    return Math.min(Math.max(xOf(at) + 10, M.left), W - M.right - TIP_W);
  };
  const tipH = () => 20 + tipLines().length * 14;

  const seriesValueAt = (s: ChartSeries, ts: number): ChartPoint | undefined => pointsByTime(s).get(ts);

  const lastValues = () =>
    props.series
      .map((s) => {
        const finite = lastPoint(s.points);
        if (finite) return { series: s, point: finite };
        // Rein unbegrenzte Serien haben keinen endlichen Wert, aber eine
        // Anzeige („∞“) im letzten beobachteten Punkt.
        const display = [...s.points].reverse().find((p) => p.display);
        return display ? { series: s, point: display } : null;
      })
      .filter((x): x is { series: ChartSeries; point: ChartPoint } => x !== null);

  const hasData = () => props.series.some((s) => s.points.some((p) => p.value !== null));

  return (
    <figure class="min-w-0 rounded-box border border-base-300 bg-base-200/40 p-4" data-testid={props.testId}>
      <figcaption class="mb-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <span class="font-semibold">
          {props.title} <span class="text-xs font-normal text-base-content/60">{props.unit}</span>
        </span>
        <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-base-content/70">
          <For each={lastValues()}>
            {(x) => (
              <span>
                {x.series.label}: <span class="font-medium text-base-content">{x.point.display ?? props.format(x.point.value!)}</span>
              </span>
            )}
          </For>
          {props.actions}
        </div>
      </figcaption>

      <Show when={hasData()} fallback={<p class="py-8 text-center text-sm text-base-content/60">{props.emptyText ?? props.t.chartNoData}</p>}>
        <div class="overflow-x-auto">
          <svg
            viewBox={`0 0 ${W} ${H()}`}
            class="h-auto w-full min-w-[480px]"
            role="img"
            aria-label={`${props.title}: ${lastValues().map((x) => `${x.series.label} ${x.point.display ?? props.format(x.point.value!)}`).join(", ")}`}
            onPointerLeave={() => setHoverTs(null)}
          >
            <title>{props.title}</title>

            {/* Gitter + Y-Achse */}
            <For each={yTicks()}>
              {(v) => (
                <g>
                  <line x1={M.left} x2={W - M.right} y1={yOf(v)} y2={yOf(v)} class="stroke-base-300" stroke-width="1" stroke-dasharray={v === 0 ? undefined : "2 4"} />
                  <text x={M.left - 8} y={yOf(v) + 4} text-anchor="end" font-size="11" class="fill-base-content" opacity="0.65">
                    {props.format(v)}
                  </text>
                </g>
              )}
            </For>

            {/* X-Achse */}
            <For each={xTicks()}>
              {(at) => (
                <text x={xOf(at)} y={H() - M.bottom + 18} text-anchor="middle" font-size="11" class="fill-base-content" opacity="0.65">
                  {axisLabel(at)}
                </text>
              )}
            </For>
            <line x1={M.left} x2={W - M.right} y1={H() - M.bottom} y2={H() - M.bottom} class="stroke-base-300" stroke-width="1" />

            {/* Orientierungslinien (gestrichelt) */}
            <For each={props.references ?? []}>
              {(s) => (
                <path d={pathOf(s.points, xOf, yOf, s.step ?? true)} class={`fill-none ${s.color}`} stroke="currentColor" stroke-width="1.25" stroke-dasharray="4 4" opacity="0.55" />
              )}
            </For>

            {/* Datenlinien */}
            <For each={props.series}>
              {(s) => (
                <g>
                  <path d={pathOf(s.points, xOf, yOf, s.step ?? false)} class={`fill-none ${s.color}`} stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" />
                  <For each={changePoints(s.points)}>
                    {(p) => (
                      <circle cx={xOf(p.at)} cy={yOf(p.value!)} r="2.2" class={`fill-current ${s.color}`}>
                        <title>{`${s.label} · ${dayLabel(p.at)}: ${p.display ?? props.format(p.value!)}`}</title>
                      </circle>
                    )}
                  </For>
                </g>
              )}
            </For>

            {/* Interaktionsfläche: Hover/Tap-Tooltip nach der Hydration */}
            <rect
              x={M.left}
              y={M.top}
              width={plotW()}
              height={plotH()}
              fill="transparent"
              onPointerMove={onPointer}
              onPointerDown={onPointer}
            />

            <Show when={hoverTs() !== null}>
              <g class="pointer-events-none">
                <line
                  x1={xOf(new Date(hoverTs()!).toISOString())}
                  x2={xOf(new Date(hoverTs()!).toISOString())}
                  y1={M.top}
                  y2={H() - M.bottom}
                  class="stroke-base-content"
                  stroke-width="1"
                  stroke-dasharray="3 3"
                  opacity="0.5"
                />
                <For each={props.series}>
                  {(s) => (
                    <Show when={seriesValueAt(s, hoverTs()!)?.value !== undefined && seriesValueAt(s, hoverTs()!)?.value !== null}>
                      <circle cx={xOf(seriesValueAt(s, hoverTs()!)!.at)} cy={yOf(seriesValueAt(s, hoverTs()!)!.value!)} r="3.5" class={`fill-current ${s.color}`} stroke-width="1.5" />
                    </Show>
                  )}
                </For>
                <g transform={`translate(${tipX()}, ${M.top + 4})`}>
                  <rect width={TIP_W} height={tipH()} rx="5" class="fill-base-100 stroke-base-300" stroke-width="1" />
                  <text x="8" y="14" font-size="10" class="fill-base-content" opacity="0.7">
                    {dayLabel(new Date(hoverTs()!).toISOString())}
                  </text>
                  <For each={tipLines()}>
                    {(line, i) => (
                      <text x="8" y={28 + i() * 14} font-size="11" class={`fill-current ${line.color}`}>
                        {line.label}: {line.value}
                      </text>
                    )}
                  </For>
                </g>
              </g>
            </Show>
          </svg>
        </div>

        <div class="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-base-content/70">
          <For each={props.series}>
            {(s) => (
              <span class="inline-flex items-center gap-1.5">
                <span class={`inline-block h-2.5 w-2.5 rounded-full bg-current ${s.color}`} aria-hidden="true" />
                {s.label}
              </span>
            )}
          </For>
          <For each={props.references ?? []}>
            {(s) => (
              <span class="inline-flex items-center gap-1.5">
                <span class={`inline-block h-0 w-3 border-t-2 border-dashed border-current ${s.color}`} aria-hidden="true" />
                {s.label}
              </span>
            )}
          </For>
        </div>
      </Show>
    </figure>
  );
}

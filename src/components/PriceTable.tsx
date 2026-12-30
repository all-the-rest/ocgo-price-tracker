import { createMemo, For, onCleanup, Show } from "solid-js";
import type { Translation } from "../i18n";
import { HEADING_IDS } from "../headings";
import Heading, { AnchorLink } from "./Heading";
import type { Basis, HolidayCalendars, Model, PeakRules, Plan } from "../types";
import { fmt, fmtContextWindow, fmtPricing, modelAnchorId } from "../util";
import { historySlug } from "../history";
import { pagePath } from "../routes";
import { fieldPrice, formatTokens, formatReqPerMonth, requestCost, requestsPerMonth, usageOf, usageBadgeClass } from "../weighted";
import { actualPaid } from "../fees";
import { CapabilityBadges, CapabilityFilter, capsOf, type CapId } from "../capabilities";
import { setupDragScroll } from "../dragscroll";
import Tooltip from "./Tooltip";
import ModelId from "./ModelId";
import { openShareDialog } from "./ShareDialog";
import PeakIndicator, { isPeakTier, isTierActive, usePeakClock } from "./PeakIndicator";
import { calendarFor, peakRuleFor } from "../config/peakPricing";
import type { SortField, SortState } from "../sort";

interface PriceTableProps {
  models: Model[];
  t: Translation;
  lang: "de" | "en";
  basis: Basis;
  setBasis: (b: Basis) => void;
  sort: SortState;
  setSort: (u: (prev: SortState) => SortState) => void;
  caps: CapId[];
  setCaps: (u: (prev: CapId[]) => CapId[]) => void;
  showTraining: boolean;
  setShowTraining: (v: boolean) => void;
  plan: Plan;
  peakRules?: PeakRules;
  holidayCalendars?: HolidayCalendars;
}

const formatMult = (n: number, lang: "de" | "en") =>
  new Intl.NumberFormat(lang === "de" ? "de-DE" : "en-US", { maximumFractionDigits: 2 }).format(n);

const factorPhrase = (mult: number, lang: "de" | "en", kind: "price" | "value"): string => {
  const n = formatMult(mult, lang);
  if (kind === "price") {
    if (mult === 1) return lang === "de" ? "Listenpreis" : "list price";
    if (mult === 0.5) return lang === "de" ? "halber Preis" : "half price";
    return lang === "de" ? `${n}-facher Preis` : `${n}× the price`;
  }
  return `${n}×`;
};

export default function PriceTable(props: PriceTableProps) {
  const now = usePeakClock();

  // Drag-to-Scroll für JEDEN Tabellen-Scroller (Haupt-, Decision-,
  // Embedding-Tabelle); die Disposer räumt der Komponenten-Unmount auf.
  const scrollerDisposers: Array<() => void> = [];
  const registerScroller = (el: HTMLDivElement) => {
    scrollerDisposers.push(setupDragScroll(el));
  };
  onCleanup(() => {
    for (const dispose of scrollerDisposers) dispose();
  });

  const sortValue = (m: Model, f: SortField): number | string | null => {
    if (f === "cost") return requestCost(m, props.basis, props.plan);
    if (f === "requests") return requestsPerMonth(m, props.plan);
    if (f === "name") return m.name.toLowerCase();
    if (f === "usage") return usageOf(m, props.plan) ?? Infinity; // unbegrenzte Nutzung = bester Wert
    if (f === "input" || f === "output" || f === "cachedRead" || f === "cachedWrite") {
      return fieldPrice(m, f, props.basis, props.plan);
    }
    return m[f];
  };

  const compareModels = (a: Model, b: Model, field: SortField, dir: number) => {
    const va = sortValue(a, field);
    const vb = sortValue(b, field);
    if (va === null && vb === null) return 0;
    if (va === null) return 1;
    if (vb === null) return -1;
    if (typeof va === "number" && typeof vb === "number") return (va - vb) * dir;
    return String(va).localeCompare(String(vb), undefined, { numeric: true, sensitivity: "base" }) * dir;
  };

  // Filter zuerst (Training + Fähigkeiten, unverändert), dann in die drei
  // Tabellen-Gruppen splitten und JEDE Gruppe mit demselben Sortierzustand
  // sortieren. Unbekannte/fehlende Typen bleiben in der Haupttabelle.
  const filtered = createMemo(() => {
    let models = props.models;
    if (!props.showTraining) {
      models = models.filter((m) => !(m.privacy && m.privacy.training === true));
    }
    if (props.caps.length > 0) {
      models = models.filter((m) => {
        const s = capsOf(m);
        return props.caps.some((cap) => s.has(cap));
      });
    }
    return models;
  });

  const grouped = createMemo(() => {
    const { field, dir } = props.sort;
    const groups: { main: Model[]; decision: Model[]; embedding: Model[] } = {
      main: [],
      decision: [],
      embedding: [],
    };
    for (const m of filtered()) {
      if (m.type === "decision") groups.decision.push(m);
      else if (m.type === "embedding") groups.embedding.push(m);
      else groups.main.push(m);
    }
    for (const rows of [groups.main, groups.decision, groups.embedding]) {
      rows.sort((a, b) => compareModels(a, b, field, dir));
    }
    return groups;
  });

  const thSort = (field: SortField, label: string, right?: boolean, tooltip?: string, visibleLabel = label) => {
    const active = props.sort.field === field;
    return (
      <th class={right ? "text-right" : ""}>
        <button
          class="inline-flex items-center gap-1 whitespace-nowrap"
          classList={{ "text-primary": active }}
          aria-label={`${label} (${active ? (props.sort.dir === 1 ? "desc" : "asc") : "sort"})`}
          onClick={() => props.setSort((s) => ({ field, dir: s.field === field ? (s.dir === 1 ? -1 : 1) : 1 }))}
        >
          <span>{visibleLabel}</span>
          <Show when={tooltip}>
            {(tip) => (
              <Tooltip tip={tip()} class="inline-flex">
                <svg
                  class="h-3.5 w-3.5 text-base-content/70"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  aria-hidden="true"
                >
                  <circle cx="12" cy="12" r="10" />
                  <path d="M12 16v-4" />
                  <path d="M12 8h.01" />
                </svg>
              </Tooltip>
            )}
          </Show>
          {active ? <span aria-hidden="true">{props.sort.dir === 1 ? "▲" : "▼"}</span> : null}
        </button>
      </th>
    );
  };

  const patternTooltip = (m: Model) => {
    const p = m.pattern;
    if (!p) return "";
    return props.t.patternTooltip
      .replace("{input}", formatTokens(p.input, props.lang))
      .replace("{cached}", formatTokens(p.cachedRead, props.lang))
      .replace("{output}", formatTokens(p.output, props.lang));
  };

  // Anteil am Credit-Claim (`plan.creditsMonthly`); zuerst gegen tatsächlich gezahlten Preis prüfen.
  const usagePct = (usage: number) => props.plan.creditsMonthly === null ? null : Math.round((usage / props.plan.creditsMonthly) * 100);

  const factorNote = createMemo(() => {
    if (props.basis === "list") return "";
    const usages = [...new Set(props.models.map((m) => usageOf(m, props.plan)))]
      .filter((u): u is number => u !== null)
      .sort((a, b) => a - b);
    if (props.basis === "paid") {
      const rows = usages
        .map((u) => `$${u} → ${factorPhrase(u / actualPaid(props.plan), props.lang, "value")}`)
        .join(" · ");
      return props.t.paidNote.replace("{paid}", String(actualPaid(props.plan))).replace("{rows}", rows);
    }
    const creditsMonthly = props.plan.creditsMonthly;
    if (creditsMonthly === null) return props.t.fullBasisUnknown;
    const rows = usages
      .map((u) => `$${u} → ${factorPhrase(creditsMonthly / u, props.lang, "price")}`)
      .join(" · ");
    return props.t.factorNote.replace("{credit}", String(creditsMonthly)).replace("{rows}", rows);
  });

  const priceCell = (n: number | null | undefined) => {
    const s = fmt(n);
    const isNull = s === "–";
    return (
      <span class="grid w-full grid-cols-[1.5rem_1fr]">
        <span class="text-right">{isNull ? "" : "$"}</span>
        <span class="text-right tabular-nums">{isNull ? "–" : s.slice(1)}</span>
      </span>
    );
  };

  // Eine Tabellen-Implementierung für Haupt-, Decision- und Embedding-Tabelle,
  // damit Spalten/Markup nicht auseinanderdriften. Der Scroller jeder Tabelle
  // bekommt Drag-to-Scroll.
  const priceTable = (rows: () => Model[]) => (
    <div ref={registerScroller} class="mt-4 max-w-full overflow-x-auto">
      <table class="table table-zebra table-sm table-pin-rows">
        <thead>
          <tr>
            {thSort("name", props.t.colModel)}
            <th>{props.t.capsLabel}</th>
            {thSort("input", props.t.colInput, true)}
            {thSort("output", props.t.colOutput, true)}
            {thSort("cachedRead", props.t.colCachedRead, true)}
            {thSort("cachedWrite", props.t.colCachedWrite, true)}
            {thSort("usage", props.t.colUsage, true)}
            {thSort("cost", props.t.colWeighted, true, props.t.tooltipWeighted, props.t.colWeightedShort)}
            {thSort("requests", props.t.colRequests, true, props.t.requestsTooltip, props.t.colRequestsShort)}
          </tr>
          <tr>
            <th></th>
            <th></th>
            <th class="text-right font-normal text-base-content/70">{props.t.per1m}</th>
            <th class="text-right font-normal text-base-content/70">{props.t.per1m}</th>
            <th class="text-right font-normal text-base-content/70">{props.t.per1m}</th>
            <th class="text-right font-normal text-base-content/70">{props.t.per1m}</th>
            <th></th>
            <th class="text-right font-normal text-base-content/70">{props.t.perReq}</th>
            <th class="text-right font-normal text-base-content/70">{props.t.perMonth}</th>
          </tr>
        </thead>
        <tbody>
          <For each={rows()}>
            {(m) => (
              <tr
                id={modelAnchorId(m)}
                class="scroll-mt-24"
                classList={{
                  "opacity-50":
                    isPeakTier(m.tier) &&
                    peakRuleFor(props.peakRules, m.name) !== undefined &&
                    !isTierActive(
                      m.tier,
                      now(),
                      peakRuleFor(props.peakRules, m.name),
                      calendarFor(props.holidayCalendars, peakRuleFor(props.peakRules, m.name)),
                    ),
                }}
              >
                <th class="font-medium">
                  {/* Flex statt block: der Name darf umbrechen, Copy-Icon und
                      Permalink bleiben aber in der ersten Zeile verankert. */}
                  <span class="flex items-baseline gap-1">
                    <span class="model-name">{m.name}</span>
                    <Show when={m.id}>
                      {(id) => <ModelId id={id()} t={props.t} />}
                    </Show>
                    <a
                      href={pagePath({ page: "model", slug: historySlug(m.name, m.tier) }, props.lang)}
                      class="inline-flex translate-y-px items-center text-base-content/50 hover:text-primary focus:text-primary"
                      aria-label={props.t.historyModelLink}
                      title={props.t.historyModelLink}
                    >
                      <span class="icon-[material-symbols--monitoring] h-3.5 w-3.5" aria-hidden="true" />
                    </a>
                    <AnchorLink id={modelAnchorId(m)} label={props.t.modelPermalink} title={props.t.modelPermalink} />
                  </span>
                  <Show when={m.provider || m.contextWindow != null}>
                    <span class="block text-xs font-normal text-base-content/70">
                      {[
                        m.provider,
                        m.contextWindow != null
                          ? `${fmtContextWindow(m.contextWindow)} ${props.t.contextTokens}`
                          : null,
                      ]
                        .filter((s): s is string => Boolean(s))
                        .join(" · ")}
                    </span>
                  </Show>
                  <Show when={m.tier}>
                    {(tier) => (
                      <Show
                        when={isPeakTier(tier()) && peakRuleFor(props.peakRules, m.name) !== undefined}
                        fallback={<span class="block text-xs font-normal text-base-content/70">{tier()}</span>}
                      >
                        <span class="flex items-center text-xs font-normal text-base-content/70">
                          <PeakIndicator
                            tier={tier()}
                            rule={peakRuleFor(props.peakRules, m.name)!}
                            calendar={calendarFor(props.holidayCalendars, peakRuleFor(props.peakRules, m.name))}
                            now={now()}
                            t={props.t}
                            lang={props.lang}
                          />
                        </span>
                      </Show>
                    )}
                  </Show>
                </th>
                <td>
                  <CapabilityBadges m={m} t={props.t} />
                </td>
                <td>{priceCell(fieldPrice(m, "input", props.basis, props.plan))}</td>
                <td>{priceCell(fieldPrice(m, "output", props.basis, props.plan))}</td>
                <td>{priceCell(fieldPrice(m, "cachedRead", props.basis, props.plan))}</td>
                <td>{priceCell(fieldPrice(m, "cachedWrite", props.basis, props.plan))}</td>
                <td class="text-right whitespace-nowrap">
                  <Show
                    when={usageOf(m, props.plan)}
                    fallback={
                      <Tooltip tip={props.t.usageUnlimited} class="inline-block">
                        <span class="badge badge-sm badge-success font-bold text-base-content">∞</span>
                      </Tooltip>
                    }
                  >
                    {(usage) => (
                      <Tooltip
                        tip={(props.plan.creditsMonthly === null ? props.t.usageTooltipNoCredit : props.t.usageTooltip)
                          .replace("{pct}", String(usagePct(usage()) ?? props.t.noValue))
                          .replace("{usage}", String(usage()))
                          .replace("{credit}", String(props.plan.creditsMonthly ?? props.t.noValue))
                          .replace("{mult}", formatMult(usage() / actualPaid(props.plan), props.lang))
                          .replace("{paid}", String(actualPaid(props.plan)))}
                        class="inline-block"
                      >
                        <span
                          class={`badge badge-sm ${usageBadgeClass(usage(), props.plan)}`}
                        >
                          ${usage()} · {formatMult(usage() / actualPaid(props.plan), props.lang)}×
                        </span>
                      </Tooltip>
                    )}
                  </Show>
                </td>
                <td>
                  <Show when={m.pattern} fallback={priceCell(requestCost(m, props.basis, props.plan))}>
                    <Tooltip tip={patternTooltip(m)} class="block">
                      {priceCell(requestCost(m, props.basis, props.plan))}
                    </Tooltip>
                  </Show>
                </td>
                <td class="text-right tabular-nums whitespace-nowrap">
                  <Show
                    when={requestsPerMonth(m, props.plan)}
                    fallback={priceCell(null)}
                  >
                    {(rpm) => <span>{formatReqPerMonth(rpm(), props.lang)}</span>}
                  </Show>
                </td>
              </tr>
            )}
          </For>
        </tbody>
      </table>
    </div>
  );

  return (
    <section id={HEADING_IDS.prices} class="mt-10">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <Heading anchor={HEADING_IDS.prices}>{props.t.headingPrices}</Heading>
        <div class="flex items-center gap-2">
          <a class="btn btn-sm" href={pagePath({ page: "models" }, props.lang)}>
            <span class="icon-[material-symbols--monitoring] h-4 w-4" aria-hidden="true" />
            {props.t.historyNav}
          </a>
          <button class="btn btn-sm" onClick={openShareDialog} aria-haspopup="dialog">
            <span class="icon-[material-symbols--share] h-4 w-4" aria-hidden="true" />
            {props.t.share}
          </button>
        </div>
      </div>

      <div class="mt-4 flex flex-wrap items-center gap-3">
        <span>{props.t.basisLabel}</span>
        <div class="join join-vertical sm:join-horizontal">
          <button
            class="join-item btn btn-sm text-xs sm:text-sm whitespace-nowrap"
            classList={{ "btn-active": props.basis === "list", "btn-primary": props.basis === "list" }}
            onClick={() => props.setBasis("list")}
          >
            {props.t.basisList}
          </button>
          <button
            class="join-item btn btn-sm text-xs sm:text-sm whitespace-nowrap"
            classList={{ "btn-active": props.basis === "full", "btn-primary": props.basis === "full" }}
            disabled={props.plan.creditsMonthly === null}
            onClick={() => props.setBasis("full")}
          >
            {props.plan.creditsMonthly === null ? props.t.basisFullUnavailable : fmtPricing(props.t.basisFull, props.plan.creditsMonthly, props.plan.priceMonthly)}
          </button>
          <button
            class="join-item btn btn-sm text-xs sm:text-sm whitespace-nowrap"
            classList={{ "btn-active": props.basis === "paid", "btn-primary": props.basis === "paid" }}
            onClick={() => props.setBasis("paid")}
          >
            {fmtPricing(props.t.basisPaid, props.plan.creditsMonthly, props.plan.priceMonthly)}
          </button>
        </div>
        <Show when={props.basis === "full" || props.basis === "paid"}>
          <span class="text-sm text-base-content/70">{factorNote()}</span>
        </Show>
      </div>

      <CapabilityFilter
        value={() => props.caps}
        setter={props.setCaps}
        t={props.t}
        trailing={
          <label class="label cursor-pointer gap-2 order-first lg:order-last">
            <span class="label-text">{props.t.trainingFilter}</span>
            <input
              type="checkbox"
              class="toggle toggle-primary toggle-sm"
              checked={props.showTraining}
              onChange={(e) => props.setShowTraining(e.currentTarget.checked)}
            />
          </label>
        }
      />

      {priceTable(() => grouped().main)}

      <Show when={grouped().decision.length > 0}>
        <section id={HEADING_IDS.decisionModels} class="mt-8">
          <Heading level={3} anchor={HEADING_IDS.decisionModels} class="text-base font-bold">
            {props.t.headingDecisionModels}
          </Heading>
          {priceTable(() => grouped().decision)}
        </section>
      </Show>

      <Show when={grouped().embedding.length > 0}>
        <section id={HEADING_IDS.embeddingModels} class="mt-8">
          <Heading level={3} anchor={HEADING_IDS.embeddingModels} class="text-base font-bold">
            {props.t.headingEmbeddingModels}
          </Heading>
          {priceTable(() => grouped().embedding)}
        </section>
      </Show>
    </section>
  );
}

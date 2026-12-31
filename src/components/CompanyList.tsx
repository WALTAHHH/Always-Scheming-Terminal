"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { FeedItem } from "@/lib/database.types";
import type { EntityData } from "@/lib/entity-client";
import {
  buildListOptions,
  companiesInList,
  defaultList,
  mapLimited,
  mentionCounts,
  publicCompanies,
  rangeChangePercent,
  SORT_LABELS,
  sortRows,
  type ChartRange,
  type HistoryPoint,
  type ListId,
  type Quote,
  type SortKey,
} from "@/lib/companies-list";
import { unwatchEntity, watchEntity, WATCHLIST_CHANGED_EVENT, type WatchlistEntry } from "@/lib/watchlist";
import { marketCapUsd } from "@/lib/fx";
import { fetchStock, type StockPriority } from "@/lib/stock-client";
import { directionLabel, isAscending, SortButton } from "./SortButton";
import { openCompanyDrawer } from "./CompanyDrawer";
import { BenchmarkStrip, type BenchmarkEntry } from "./BenchmarkStrip";
import { CompanyTable } from "./CompanyTable";
import { ChangeText, formatPrice, MiniSpark, type StockEntry } from "./company-cells";
import {
  BENCHMARKS,
  equalWeightChange,
  equalWeightSeries,
  MY_LIST_COLOR,
  MY_LIST_SERIES,
  normalizedSeries,
  previousClose,
  seriesChange,
  toggleCharted,
  type ChartedCompany,
} from "@/lib/benchmarks";

export const RANGE_OPTIONS: { value: ChartRange; label: string; range: string; interval: string }[] = [
  { value: "1d", label: "1D", range: "1d", interval: "5m" },
  { value: "1w", label: "1W", range: "5d", interval: "1h" },
  { value: "1mo", label: "1M", range: "1mo", interval: "1d" },
  { value: "3mo", label: "3M", range: "3mo", interval: "1d" },
  { value: "6mo", label: "6M", range: "6mo", interval: "1d" },
  { value: "1y", label: "1Y", range: "1y", interval: "1wk" },
];


export interface AsIndexSummary {
  change: number | null;
  onOpen: () => void;
}

interface CompanyListProps {
  items: FeedItem[];
  range: ChartRange;
  onRangeChange: (range: ChartRange) => void;
  asIndex?: AsIndexSummary;
  /** "list" for phones and the tray; "table" for the wide /companies page. */
  variant?: "list" | "table";
}

/** A failed quote is retried after this delay, up to MAX_QUOTE_ATTEMPTS tries in all. */
export const RETRY_DELAY_MS = 30_000;
export const MAX_QUOTE_ATTEMPTS = 4;

/** Watchlist entries → ids, or null when signed out (the API answers 401). */
async function loadWatchlist(): Promise<{ ids: Set<string>; entries: WatchlistEntry[] } | null> {
  try {
    const res = await fetch("/api/v1/watchlist", { cache: "no-store" });
    if (res.status === 401) return null;
    if (!res.ok) return { ids: new Set(), entries: [] };
    const json = await res.json();
    const entries: WatchlistEntry[] = Array.isArray(json?.data) ? json.data : [];
    return { ids: new Set(entries.map((e) => e.entity_id)), entries };
  } catch {
    return { ids: new Set(), entries: [] };
  }
}

/** A watched company that is not in the public list (private, or no ticker). */
function entityFromWatchEntry(entry: WatchlistEntry): EntityData | null {
  if (!entry.entity) return null;
  return {
    id: entry.entity_id,
    canonical_name: entry.entity.canonical_name,
    entity_type: (entry.entity.entity_type as EntityData["entity_type"]) ?? "company",
    ticker: entry.entity.ticker,
    exchange: entry.entity.exchange,
    is_public: !!entry.entity.ticker,
    ir_url: null,
    sec_url: null,
    segment: null,
    market_cap_b: null,
    entity_aliases: [],
  };
}

export function CompanyList({ items, range, onRangeChange, asIndex, variant = "list" }: CompanyListProps) {
  const [entities, setEntities] = useState<EntityData[] | null>(null);
  const [watch, setWatch] = useState<{ ids: Set<string>; entries: WatchlistEntry[] } | null | undefined>(
    undefined
  );
  const [list, setList] = useState<ListId | null>(null);
  const [sort, setSort] = useState<SortKey>("name");
  const [reversed, setReversed] = useState(false);
  const [stock, setStock] = useState<Record<string, StockEntry>>({});
  // Companies added to the compare chart, kept while the reader switches lists and ranges.
  const [charted, setCharted] = useState<ChartedCompany[]>([]);
  const [adding, setAdding] = useState(false);
  const [query, setQuery] = useState("");
  const requested = useRef(new Set<string>());

  useEffect(() => {
    let cancelled = false;
    fetch("/api/v1/entities?public=true")
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        if (!cancelled) setEntities(Array.isArray(json?.data) ? json.data : []);
      })
      .catch(() => {
        if (!cancelled) setEntities([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const refreshWatchlist = useCallback(() => {
    loadWatchlist().then(setWatch);
  }, []);
  useEffect(() => {
    refreshWatchlist();
    window.addEventListener(WATCHLIST_CHANGED_EVENT, refreshWatchlist);
    return () => window.removeEventListener(WATCHLIST_CHANGED_EVENT, refreshWatchlist);
  }, [refreshWatchlist]);

  const watchedIds = watch ? watch.ids : null;

  // Every entity the page knows: public companies plus watched private ones.
  const known = useMemo(() => {
    const pub = entities ?? [];
    const ids = new Set(pub.map((e) => e.id));
    const extra = (watch?.entries ?? [])
      .filter((e) => !ids.has(e.entity_id))
      .map(entityFromWatchEntry)
      .filter((e): e is EntityData => !!e);
    return [...pub, ...extra];
  }, [entities, watch]);

  // Pick the opening list once both the companies and the watchlist are known.
  const ready = entities !== null && watch !== undefined;
  useEffect(() => {
    // `cur` keeps a list the reader tapped before this effect ran.
    if (ready && list === null) setList((cur) => cur ?? defaultList(watchedIds));
  }, [ready, list, watchedIds]);

  const options = useMemo(() => buildListOptions(known, watchedIds), [known, watchedIds]);
  const activeList: ListId = list ?? "all";
  const members = useMemo(
    () => companiesInList(activeList, known, watchedIds),
    [activeList, known, watchedIds]
  );

  // Quotes and history for the companies on screen, for the chosen range.
  // Waits for the opening list, so it never loads All just to show My list.
  // A failed quote is retried once the retry timer ticks (30 seconds).
  // Each ticker gets at most MAX_QUOTE_ATTEMPTS tries; the timer waits while
  // the tab is hidden.
  const [retryTick, setRetryTick] = useState(0);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const attempts = useRef(new Map<string, number>());
  const unmounted = useRef(false);
  useEffect(() => {
    unmounted.current = false;
    return () => {
      unmounted.current = true;
      if (retryTimer.current) clearTimeout(retryTimer.current);
      retryTimer.current = null;
    };
  }, []);
  const scheduleRetry = useCallback(() => {
    if (retryTimer.current || unmounted.current) return;
    const tick = () => {
      if (unmounted.current) return;
      if (typeof document !== "undefined" && document.hidden) {
        retryTimer.current = setTimeout(tick, RETRY_DELAY_MS);
        return;
      }
      retryTimer.current = null;
      setRetryTick((t) => t + 1);
    };
    retryTimer.current = setTimeout(tick, RETRY_DELAY_MS);
  }, []);
  // My list feeds the benchmark card even while another list is on screen.
  const myList = useMemo(
    () => (watchedIds ? companiesInList("mine", known, watchedIds) : []),
    [known, watchedIds]
  );
  // Once the list on screen has its quotes, the rest of All loads in the
  // background, so switching lists shows a filled list instead of rows
  // trickling in.
  const onScreenSettled =
    list !== null &&
    members.every((e) => {
      if (!e.ticker) return true;
      const s = stock[`${e.ticker}:${range}`];
      return !!s && !s.loading;
    });
  const wanted = useMemo(() => {
    const out = new Set<string>();
    for (const e of [...members, ...myList]) if (e.ticker) out.add(e.ticker);
    for (const b of BENCHMARKS) out.add(b.symbol);
    // A charted company keeps its line when another list or range is picked.
    for (const c of charted) {
      const ticker = known.find((e) => e.id === c.id)?.ticker;
      if (ticker) out.add(ticker);
    }
    return [...out];
  }, [members, myList, charted, known]);
  const background = useMemo(
    () => (onScreenSettled ? publicCompanies(known).map((e) => e.ticker!) : []),
    [known, onScreenSettled]
  );
  // The /api/stock budget (120 a minute per IP) is shared with the ticker bar
  // (src/lib/stock-client.ts caches and paces both), so background loading
  // runs two at a time, only for the range on screen,
  // and stops for good after the first rate-limit answer.
  const rangeNow = useRef(range);
  rangeNow.current = range;
  const backgroundOk = useRef(true);
  // Background items wait here, outside `requested`, until a worker picks
  // them up, so a list the reader opens meanwhile loads them in the fast lane.
  const queued = useRef(new Set<string>());
  useEffect(() => {
    if (list === null) return;
    const config = RANGE_OPTIONS.find((r) => r.value === range)!;
    const tickers = wanted.filter((t) => !requested.current.has(`${t}:${range}`));
    const extra = backgroundOk.current
      ? background.filter((t) => {
          const key = `${t}:${range}`;
          return !requested.current.has(key) && !queued.current.has(key) && !tickers.includes(t);
        })
      : [];
    if (tickers.length === 0 && extra.length === 0) return;
    for (const t of tickers) {
      requested.current.add(`${t}:${range}`);
      queued.current.delete(`${t}:${range}`); // the fast lane takes it from the background queue
    }
    for (const t of extra) queued.current.add(`${t}:${range}`);
    const retryLater = (key: string, counts = true) => {
      if (!counts) {
        // Nothing was sent (a rate-limit pause is on): try again later
        // without spending one of the ticker's attempts.
        requested.current.delete(key);
        scheduleRetry();
        return;
      }
      const n = (attempts.current.get(key) ?? 0) + 1;
      attempts.current.set(key, n);
      if (n >= MAX_QUOTE_ATTEMPTS) return; // give up; the row stays "no quote"
      requested.current.delete(key);
      scheduleRetry();
    };
    const markLoading = (keys: string[]) =>
      setStock((prev) => {
        const next = { ...prev };
        // A retry keeps the settled no-quote row in place until a quote arrives,
        // so rows do not jump between groups every 30 seconds.
        for (const key of keys) if (!next[key]) next[key] = { quote: null, history: [], loading: true };
        return next;
      });
    markLoading(tickers.map((t) => `${t}:${range}`));
    const load = async (ticker: string, priority: StockPriority = "high") => {
      const key = `${ticker}:${range}`;
      let entry: StockEntry = { quote: null, history: [], loading: false };
      try {
        const res = await fetchStock(ticker, config.range, priority);
        if (res.status === 429) backgroundOk.current = false;
        const data = res.data;
        if (data?.quote) {
          entry = { quote: data.quote, history: data.history ?? [], loading: false, fx: data.fx };
        } else if (!data?.unavailable) {
          // Rate limit or a passing Yahoo fault: try again later. A symbol
          // Yahoo does not know ("unavailable") is not retried.
          retryLater(key, !res.paused);
        }
      } catch {
        retryLater(key);
      }
      if (unmounted.current) return;
      setStock((prev) => ({ ...prev, [key]: entry }));
    };
    const loadInBackground = async (ticker: string) => {
      const key = `${ticker}:${range}`;
      queued.current.delete(key);
      // Already taken by the fast lane, the reader moved to another range, or
      // a rate-limit answer stopped background loading: drop it unfetched.
      if (requested.current.has(key) || rangeNow.current !== range || !backgroundOk.current) return;
      if (unmounted.current) return;
      requested.current.add(key);
      markLoading([key]);
      await load(ticker, "low");
    };
    if (tickers.length) void mapLimited(tickers, 6, load);
    if (extra.length) void mapLimited(extra, 2, loadInBackground);
  }, [list, wanted, background, range, retryTick, scheduleRetry]);

  const benchmarks = useMemo((): BenchmarkEntry[] => {
    const entry = (symbol: string) => stock[`${symbol}:${range}`];
    // On 1D every line starts from the previous close, so it ends at the day change.
    const baselineFor = (s: StockEntry | undefined) => (range === "1d" ? previousClose(s?.quote) : null);
    const line = (s: StockEntry | undefined) => {
      const series = normalizedSeries(s?.history, undefined, baselineFor(s));
      return {
        change: range === "1d" ? rangeChangePercent(range, s?.quote, s?.history) : seriesChange(series),
        series,
        loading: !s || s.loading,
      };
    };
    const out: BenchmarkEntry[] = [];
    for (const c of charted) {
      const company = known.find((e) => e.id === c.id);
      if (!company?.ticker) continue;
      out.push({
        id: c.id,
        label: company.canonical_name,
        detail: company.ticker,
        color: c.color,
        ...line(entry(company.ticker)),
        onRemove: () => setCharted((prev) => prev.filter((x) => x.id !== c.id)),
      });
    }
    const mineTickers = myList.map((e) => e.ticker).filter((t): t is string => !!t);
    if (mineTickers.length > 0) {
      const entries = mineTickers.map(entry);
      const loading = entries.some((s) => !s || s.loading);
      // No partial average while members are still loading.
      const series = loading
        ? null
        : equalWeightSeries(
            entries.map((s) => s?.history),
            undefined,
            entries.map((s) => baselineFor(s))
          );
      out.push({
        id: MY_LIST_SERIES,
        label: "★ My list",
        detail: "equal weight",
        color: MY_LIST_COLOR,
        // 1D: the average of the rows' day changes, like the rows below.
        change: loading
          ? null
          : range === "1d"
            ? equalWeightChange(entries.map((s) => rangeChangePercent(range, s?.quote, s?.history)))
            : seriesChange(series),
        series,
        loading,
      });
    }
    for (const b of BENCHMARKS) {
      out.push({
        id: b.symbol,
        label: b.label,
        detail: b.detail,
        color: b.color,
        ...line(entry(b.symbol)),
      });
    }
    return out;
  }, [stock, range, myList, charted, known]);

  const mentions = useMemo(() => mentionCounts(items, known), [items, known]);
  // The list shows no day column, so a day sort picked in the table reads as
  // "Change" there; on 1D the two are the same, so the table shows it as "1D".
  const effectiveSort: SortKey =
    variant === "list" && sort === "day" ? "change" : variant === "table" && range === "1d" && sort === "change" ? "day" : sort;

  const rows = useMemo(() => {
    const built = members.map((entity) => {
      const s = entity.ticker ? stock[`${entity.ticker}:${range}`] : undefined;
      const capUsd = marketCapUsd(s?.quote?.marketCap, s?.quote?.currency, s?.fx);
      return {
        entity,
        stock: s,
        change: rangeChangePercent(range, s?.quote, s?.history),
        day: s?.quote ? s.quote.changePercent : null,
        mentions: mentions.get(entity.id) ?? 0,
        // The live value first; the stored one only while there is no quote.
        marketCapB: capUsd !== null ? capUsd / 1e9 : entity.market_cap_b,
      };
    });
    const sorted = sortRows(built, effectiveSort, reversed);
    // A to Z keeps every company at its letter, with or without a quote.
    if (effectiveSort === "name") return sorted;
    // In the other sorts, rows that tried and got no quote sink to the bottom.
    const noQuote = (r: (typeof sorted)[number]) =>
      !!(r.entity.ticker && r.stock && !r.stock.loading && !r.stock.quote);
    return [...sorted.filter((r) => !noQuote(r)), ...sorted.filter(noQuote)];
  }, [members, stock, range, mentions, effectiveSort, reversed]);

  // Picking the sort already in use flips it; a new one starts its usual way round.
  const pickSort = (key: SortKey) => {
    if (key === effectiveSort) {
      setReversed((r) => !r);
      return;
    }
    setSort(key);
    setReversed(false);
  };
  const sortState = { sort: effectiveSort, reversed, onSort: pickSort };

  const toggleWatch = async (entity: EntityData) => {
    if (!watchedIds) return;
    const on = watchedIds.has(entity.id);
    // Success fires the watchlist-changed event, which refreshes the list.
    if (on) await unwatchEntity(entity.id);
    else await watchEntity(entity.id);
  };

  const searchResults = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return publicCompanies(entities ?? [])
      .filter(
        (e) =>
          e.canonical_name.toLowerCase().includes(q) ||
          (e.ticker ?? "").toLowerCase().includes(q) ||
          (e.entity_aliases ?? []).some((a) => a.alias.toLowerCase().includes(q))
      )
      .slice(0, 8);
  }, [query, entities]);

  const rangeLabel = RANGE_OPTIONS.find((r) => r.value === range)?.label ?? "";
  const rangeControls = (
    <div className="flex items-center gap-1" role="group" aria-label="Range">
      {RANGE_OPTIONS.map((r) => (
        <button
          key={r.value}
          type="button"
          onClick={() => onRangeChange(r.value)}
          aria-pressed={range === r.value}
          className={`px-1 py-1 ${range === r.value ? "text-ast-accent" : "hover:text-ast-text"}`}
        >
          {r.label}
        </button>
      ))}
    </div>
  );
  const asIndexLine = asIndex ? (
        <button
          type="button"
          onClick={asIndex.onOpen}
          disabled={asIndex.change === null}
          className="disabled:cursor-wait flex items-center justify-between gap-2 px-3 py-2 border-b border-ast-border text-xs enabled:hover:bg-ast-surface/60 transition-colors text-left"
          data-testid="as-index-line"
        >
          <span className="flex items-center gap-1.5 min-w-0">
            <span className="text-ast-pink" aria-hidden="true">◆</span>
            <span className="text-ast-text truncate">AS Primitives Index</span>
            {asIndex.change === null ? (
              <span className="text-ast-muted animate-pulse">…</span>
            ) : (
              <ChangeText value={asIndex.change} />
            )}
          </span>
          <span className="text-ast-accent shrink-0">What&apos;s this →</span>
        </button>
  ) : null;
  const chipRow = (
      <div
        className={
          variant === "table"
            ? "pt-1 flex flex-wrap gap-1.5"
            : "px-3 pt-2.5 pb-1 flex gap-1.5 overflow-x-auto [scrollbar-width:none] [&>*]:shrink-0"
        }
        role="group"
        aria-label="Company lists"
      >
        {options.map((o) => {
          const on = o.id === activeList;
          return (
            <button
              key={o.id}
              type="button"
              onClick={() => setList(o.id)}
              aria-pressed={on}
              className={`px-2.5 py-1 rounded-full border text-[11px] whitespace-nowrap transition-colors ${
                on
                  ? "border-ast-accent text-ast-accent bg-ast-accent/10"
                  : "border-ast-border text-ast-muted hover:text-ast-text"
              }`}
            >
              {o.label} · {o.count}
            </button>
          );
        })}
      </div>
  );
  const addPanel =
    adding && watchedIds ? (
        <div className={variant === "table" ? "pt-2 max-w-md" : "px-3 pb-2"} data-testid="company-add">
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search companies or tickers"
            aria-label="Search companies to add"
            className="w-full px-2 py-1.5 bg-ast-bg border border-ast-border rounded text-xs font-mono text-ast-text focus:outline-none focus:border-ast-accent"
          />
          {searchResults.length > 0 && (
            <ul className="mt-1 border border-ast-border rounded divide-y divide-ast-border">
              {searchResults.map((e) => {
                const on = watchedIds.has(e.id);
                return (
                  <li key={e.id}>
                    <button
                      type="button"
                      onClick={() => toggleWatch(e)}
                      className="w-full flex items-center justify-between px-2 py-1.5 text-xs hover:bg-ast-surface"
                    >
                      <span>
                        <span className="text-ast-text font-semibold">{e.canonical_name}</span>{" "}
                        <span className="text-ast-muted">{e.ticker}</span>
                      </span>
                      <span className={on ? "text-ast-gold" : "text-ast-muted"}>{on ? "★ In my list" : "☆ Add"}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
    ) : null;
  const footnote = (
      <p className="px-3 py-2 text-[10px] text-ast-muted">
        Prices in each listing&apos;s own currency.{" "}
        {variant === "table" ? "Mentions" : "Numbers on the right"} count stories from the last 7 days.
      </p>
  );
  const empty =
    !ready || list === null ? (
      <p className="px-3 py-4 text-xs text-ast-muted animate-pulse">Loading companies…</p>
    ) : rows.length === 0 ? (
      <p className="px-3 py-4 text-xs text-ast-muted" data-testid="company-list-empty">
        {activeList === "mine"
          ? "Your list is empty. Star a company here or in its drawer to add it."
          : "No companies in this list yet."}
      </p>
    ) : null;

  if (variant === "table") {
    const sp = benchmarks.find((b) => b.id === "^GSPC")?.change ?? null;
    return (
      <div className="grid lg:grid-cols-[minmax(0,1fr)_340px] gap-6" data-testid="company-table-view">
        <div className="min-w-0">
          <div className="flex items-start justify-between gap-3">
            <div className="flex-1 min-w-0">{chipRow}</div>
            {watchedIds && (
              <button
                type="button"
                onClick={() => setAdding((v) => !v)}
                aria-expanded={adding}
                className="mt-2.5 text-[11px] text-ast-accent whitespace-nowrap"
              >
                ＋ Add company
              </button>
            )}
          </div>
          {addPanel}
          <div className="mt-2 border border-ast-border rounded">
            {empty ?? (
              <CompanyTable
                rows={rows}
                rangeLabel={rangeLabel}
                {...sortState}
                spChange={sp}
                watchedIds={watchedIds}
                onToggleWatch={toggleWatch}
                charted={charted}
                onToggleChart={(e) => setCharted((prev) => toggleCharted(prev, e.id))}
              />
            )}
          </div>
          {footnote}
        </div>
        <aside className="min-w-0 flex flex-col gap-3 lg:sticky lg:top-4 lg:self-start">
          <div className="border border-ast-border rounded">
            <BenchmarkStrip
              layout="column"
              rangeLabel={rangeLabel}
              entries={benchmarks}
              rangeControls={rangeControls}
              emptyHint="Tap a card, or + beside a company, to draw its line."
            />
          </div>
          {asIndex && (
            <div className="border border-ast-pink/40 rounded [&>button]:border-b-0">{asIndexLine}</div>
          )}
        </aside>
      </div>
    );
  }

  return (
    <div className="flex flex-col" data-testid="company-list">
      <BenchmarkStrip rangeLabel={rangeLabel} entries={benchmarks} rangeControls={rangeControls} />
      {asIndexLine}
      {chipRow}
      <div className="px-3 py-1.5 flex items-center justify-between gap-2 text-[11px] text-ast-muted">
        <div className="flex items-center gap-2">
        <label className="flex items-center gap-1">
          <span>Sort</span>
          <select
            value={effectiveSort}
            onChange={(e) => pickSort(e.target.value as SortKey)}
            className="bg-transparent text-ast-text border border-ast-border rounded px-1 py-0.5"
            aria-label="Sort companies"
          >
            {(Object.keys(SORT_LABELS) as SortKey[])
              .filter((k) => k !== "day") // rows here show the range change only
              .map((k) => (
              <option key={k} value={k} className="bg-ast-surface">
                {SORT_LABELS[k]}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          onClick={() => pickSort(effectiveSort)}
          title="Reverse the order"
          className="py-1 text-ast-accent whitespace-nowrap"
        >
          {directionLabel(effectiveSort, reversed)}
          <span aria-hidden="true">{isAscending(effectiveSort, reversed) ? " ↑" : " ↓"}</span>
        </button>
        </div>
        {watchedIds && (
          <button
            type="button"
            onClick={() => setAdding((v) => !v)}
            aria-expanded={adding}
            className="text-ast-accent whitespace-nowrap"
          >
            ＋ Add
          </button>
        )}
      </div>
      {addPanel}
      <div className="border-t border-ast-border">
        {empty ?? (
          <>
          <div
            className="flex items-center border-b border-ast-border text-[10px] text-ast-muted"
            role="group"
            aria-label="Sort by column"
            data-testid="company-list-headings"
          >
            <div className="flex-1 min-w-0 flex items-center gap-2.5 px-3">
              <SortButton label="Company" sortKey="name" className="flex-1 min-w-0 py-2 text-left" {...sortState} />
              <SortButton label={rangeLabel} sortKey="change" className="w-[4.75rem] shrink-0 py-2 text-right" {...sortState} />
              <SortButton
                label="News"
                sortKey="mentions"
                className="w-10 shrink-0 py-2 flex justify-end whitespace-pre tracking-normal"
                {...sortState}
              />
            </div>
            {watchedIds && <span className="w-[44px] shrink-0" />}
          </div>
          <ul>
            {rows.map(({ entity, stock: s, change, mentions: m }) => {
              const watched = !!watchedIds?.has(entity.id);
              const noQuote = !!(entity.ticker && s && !s.loading && !s.quote);
              return (
                <li
                  key={entity.id}
                  className={`flex items-center border-b border-ast-border/70 ${noQuote ? "opacity-60" : ""}`}
                  data-testid={noQuote ? "company-row-noquote" : "company-row"}
                >
                  <button
                    type="button"
                    onClick={() => openCompanyDrawer(entity.canonical_name)}
                    className="flex-1 min-w-0 flex items-center gap-2.5 px-3 py-2 text-left hover:bg-ast-surface/60 transition-colors"
                  >
                    <span className="flex-1 min-w-0">
                      <span className="block text-sm font-semibold text-ast-text truncate">
                        {entity.canonical_name}
                      </span>
                      <span className="block text-[11px] text-ast-muted truncate" data-testid="row-ticker">
                        {entity.ticker ?? "Private"}
                      </span>
                    </span>
                    <MiniSpark history={s?.history ?? []} up={(change ?? 0) >= 0} />
                    <span className="w-[4.75rem] shrink-0 text-right">
                      {s?.loading ? (
                        <span className="text-[11px] text-ast-muted animate-pulse">…</span>
                      ) : s?.quote ? (
                        <>
                          <span className="block text-sm text-ast-text">{formatPrice(s.quote)}</span>
                          <ChangeText value={change} className="block text-[11px]" />
                        </>
                      ) : (
                        <span className="text-[11px] text-ast-muted">
                          {entity.ticker ? "no quote right now" : "private"}
                        </span>
                      )}
                    </span>
                    <span className="w-10 text-right text-[11px] text-ast-gold">
                      {m > 0 && (
                        <>
                          <span aria-hidden="true">{m}</span>
                          <span className="sr-only">
                            , {m} {m === 1 ? "story" : "stories"} in the last 7 days
                          </span>
                        </>
                      )}
                    </span>
                  </button>
                  {watchedIds && (
                    <button
                      type="button"
                      onClick={() => toggleWatch(entity)}
                      aria-pressed={watched}
                      aria-label={watched ? `Remove ${entity.canonical_name} from my list` : `Add ${entity.canonical_name} to my list`}
                      className={`min-w-[44px] min-h-[44px] flex items-center justify-center text-sm ${watched ? "text-ast-gold" : "text-ast-border hover:text-ast-muted"}`}
                    >
                      ★
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
          </>
        )}
      </div>
      {footnote}
    </div>
  );
}

export { formatPrice };

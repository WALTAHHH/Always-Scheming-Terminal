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
import { openCompanyDrawer } from "./CompanyDrawer";

export const RANGE_OPTIONS: { value: ChartRange; label: string; range: string; interval: string }[] = [
  { value: "1d", label: "1D", range: "1d", interval: "5m" },
  { value: "1w", label: "1W", range: "5d", interval: "1h" },
  { value: "1mo", label: "1M", range: "1mo", interval: "1d" },
  { value: "3mo", label: "3M", range: "3mo", interval: "1d" },
  { value: "6mo", label: "6M", range: "6mo", interval: "1d" },
  { value: "1y", label: "1Y", range: "1y", interval: "1wk" },
];

interface StockEntry {
  quote: Quote | null;
  history: HistoryPoint[];
  loading: boolean;
}

export interface AsIndexSummary {
  change: number | null;
  onOpen: () => void;
}

interface CompanyListProps {
  items: FeedItem[];
  range: ChartRange;
  onRangeChange: (range: ChartRange) => void;
  asIndex?: AsIndexSummary;
}

function formatPrice(quote: Quote): string {
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: quote.currency || "USD",
      maximumFractionDigits: quote.price >= 1000 ? 0 : 2,
    }).format(quote.price);
  } catch {
    return quote.price.toFixed(2);
  }
}

function ChangeText({ value, className = "" }: { value: number | null; className?: string }) {
  if (value === null) return <span className={`text-ast-muted ${className}`}>–</span>;
  const up = value >= 0;
  return (
    <span className={`${up ? "text-ast-mint" : "text-ast-pink"} ${className}`}>
      {up ? "▲" : "▼"}
      {Math.abs(value).toFixed(1)}%
    </span>
  );
}

function MiniSpark({ history, up }: { history: HistoryPoint[]; up: boolean }) {
  if (history.length < 2) return <div className="w-[72px] h-6" aria-hidden="true" />;
  const closes = history.map((h) => h.close);
  const min = Math.min(...closes);
  const span = Math.max(...closes) - min || 1;
  const pts = closes
    .map((c, i) => `${((i / (closes.length - 1)) * 100).toFixed(1)},${(95 - ((c - min) / span) * 90).toFixed(1)}`)
    .join(" ");
  return (
    <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="w-[72px] h-6 shrink-0" aria-hidden="true">
      <polyline
        points={pts}
        fill="none"
        stroke={up ? "#00d4aa" : "#ff6b8a"}
        strokeWidth="2"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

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
    parent_id: null,
    description: null,
    ir_url: null,
    sec_url: null,
    segment: null,
    market_cap_b: null,
    entity_aliases: [],
  };
}

export function CompanyList({ items, range, onRangeChange, asIndex }: CompanyListProps) {
  const [entities, setEntities] = useState<EntityData[] | null>(null);
  const [watch, setWatch] = useState<{ ids: Set<string>; entries: WatchlistEntry[] } | null | undefined>(
    undefined
  );
  const [list, setList] = useState<ListId | null>(null);
  const [sort, setSort] = useState<SortKey>("change");
  const [stock, setStock] = useState<Record<string, StockEntry>>({});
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
    if (ready && list === null) setList(defaultList(watchedIds));
  }, [ready, list, watchedIds]);

  const options = useMemo(() => buildListOptions(known, watchedIds), [known, watchedIds]);
  const activeList: ListId = list ?? "all";
  const members = useMemo(
    () => companiesInList(activeList, known, watchedIds),
    [activeList, known, watchedIds]
  );

  // Quotes and history for the companies on screen, for the chosen range.
  useEffect(() => {
    const config = RANGE_OPTIONS.find((r) => r.value === range)!;
    const tickers = members
      .map((e) => e.ticker)
      .filter((t): t is string => !!t)
      .filter((t) => !requested.current.has(`${t}:${range}`));
    if (tickers.length === 0) return;
    for (const t of tickers) requested.current.add(`${t}:${range}`);
    setStock((prev) => {
      const next = { ...prev };
      for (const t of tickers) next[`${t}:${range}`] = { quote: null, history: [], loading: true };
      return next;
    });
    void mapLimited(tickers, 6, async (ticker) => {
      let entry: StockEntry = { quote: null, history: [], loading: false };
      try {
        const res = await fetch(
          `/api/stock/${encodeURIComponent(ticker)}?range=${config.range}&interval=${config.interval}`
        );
        if (res.ok) {
          const data = await res.json();
          entry = { quote: data.quote ?? null, history: data.history ?? [], loading: false };
        } else {
          // Let a later visit try again (rate limit, outage).
          requested.current.delete(`${ticker}:${range}`);
        }
      } catch {
        requested.current.delete(`${ticker}:${range}`);
      }
      setStock((prev) => ({ ...prev, [`${ticker}:${range}`]: entry }));
    });
  }, [members, range]);

  const mentions = useMemo(() => mentionCounts(items, known), [items, known]);

  const rows = useMemo(() => {
    const built = members.map((entity) => {
      const s = entity.ticker ? stock[`${entity.ticker}:${range}`] : undefined;
      return {
        entity,
        stock: s,
        change: rangeChangePercent(range, s?.quote, s?.history),
        mentions: mentions.get(entity.id) ?? 0,
        marketCapB:
          entity.market_cap_b ?? (s?.quote?.marketCap ? s.quote.marketCap / 1e9 : null),
      };
    });
    const sorted = sortRows(built, sort);
    // Rows that tried and got no quote sink to the bottom as one muted line each.
    const live = sorted.filter((r) => !(r.entity.ticker && r.stock && !r.stock.loading && !r.stock.quote));
    const dead = sorted.filter((r) => r.entity.ticker && r.stock && !r.stock.loading && !r.stock.quote);
    return { live, dead };
  }, [members, stock, range, mentions, sort]);

  const toggleWatch = async (entity: EntityData) => {
    if (!watchedIds) return;
    const on = watchedIds.has(entity.id);
    const ok = on ? await unwatchEntity(entity.id) : await watchEntity(entity.id);
    if (ok) refreshWatchlist();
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

  return (
    <div className="flex flex-col" data-testid="company-list">
      {asIndex && (
        <button
          type="button"
          onClick={asIndex.onOpen}
          className="flex items-center justify-between gap-2 px-3 py-2 border-b border-ast-border text-xs hover:bg-ast-surface/60 transition-colors text-left"
          data-testid="as-index-line"
        >
          <span className="flex items-center gap-1.5 min-w-0">
            <span className="text-ast-pink" aria-hidden="true">◆</span>
            <span className="text-ast-text truncate">AS Primitives Index</span>
            <ChangeText value={asIndex.change} />
          </span>
          <span className="text-ast-accent shrink-0">What&apos;s this →</span>
        </button>
      )}

      <div className="px-3 pt-2.5 pb-1 flex gap-1.5 overflow-x-auto [scrollbar-width:none] [&>*]:shrink-0" role="group" aria-label="Company lists">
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

      <div className="px-3 py-1.5 flex items-center justify-between gap-2 text-[11px] text-ast-muted">
        <label className="flex items-center gap-1">
          <span>Sort</span>
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value as SortKey)}
            className="bg-transparent text-ast-text border border-ast-border rounded px-1 py-0.5"
            aria-label="Sort companies"
          >
            {(Object.keys(SORT_LABELS) as SortKey[]).map((k) => (
              <option key={k} value={k} className="bg-ast-surface">
                {SORT_LABELS[k]}
              </option>
            ))}
          </select>
        </label>
        <div className="flex items-center gap-1" role="group" aria-label="Range">
          {RANGE_OPTIONS.map((r) => (
            <button
              key={r.value}
              type="button"
              onClick={() => onRangeChange(r.value)}
              aria-pressed={range === r.value}
              className={`px-1 ${range === r.value ? "text-ast-accent" : "hover:text-ast-text"}`}
            >
              {r.label}
            </button>
          ))}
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

      {adding && watchedIds && (
        <div className="px-3 pb-2" data-testid="company-add">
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
                        <span className="text-ast-accent font-semibold">{e.ticker}</span>{" "}
                        <span className="text-ast-muted">{e.canonical_name}</span>
                      </span>
                      <span className={on ? "text-ast-gold" : "text-ast-muted"}>{on ? "★ In my list" : "☆ Add"}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}

      <div className="border-t border-ast-border">
        {!ready || list === null ? (
          <p className="px-3 py-4 text-xs text-ast-muted animate-pulse">Loading companies…</p>
        ) : rows.live.length + rows.dead.length === 0 ? (
          <p className="px-3 py-4 text-xs text-ast-muted" data-testid="company-list-empty">
            {activeList === "mine"
              ? "Your list is empty. Star a company here or in its drawer to add it."
              : "No companies in this list yet."}
          </p>
        ) : (
          <ul>
            {rows.live.map(({ entity, stock: s, change, mentions: m }) => {
              const watched = !!watchedIds?.has(entity.id);
              return (
                <li key={entity.id} className="flex items-center border-b border-ast-border/70" data-testid="company-row">
                  <button
                    type="button"
                    onClick={() => openCompanyDrawer(entity.canonical_name)}
                    className="flex-1 min-w-0 flex items-center gap-2.5 px-3 py-2 text-left hover:bg-ast-surface/60 transition-colors"
                  >
                    <span className="w-[6.5rem] min-w-0">
                      <span className="block text-sm font-semibold text-ast-accent truncate">
                        {entity.ticker ?? "Private"}
                      </span>
                      <span className="block text-[11px] text-ast-muted truncate">{entity.canonical_name}</span>
                    </span>
                    <MiniSpark history={s?.history ?? []} up={(change ?? 0) >= 0} />
                    <span className="flex-1 text-right min-w-0">
                      {s?.loading ? (
                        <span className="text-[11px] text-ast-muted animate-pulse">…</span>
                      ) : s?.quote ? (
                        <>
                          <span className="block text-sm text-ast-text">{formatPrice(s.quote)}</span>
                          <ChangeText value={change} className="block text-[11px]" />
                        </>
                      ) : (
                        <span className="text-[11px] text-ast-muted">{entity.ticker ? "–" : "private"}</span>
                      )}
                    </span>
                    <span
                      className="w-7 text-right text-[11px] text-ast-gold"
                      title={`${m} ${m === 1 ? "story" : "stories"} in the last 7 days`}
                    >
                      {m > 0 ? m : ""}
                    </span>
                  </button>
                  {watchedIds && (
                    <button
                      type="button"
                      onClick={() => toggleWatch(entity)}
                      aria-pressed={watched}
                      aria-label={watched ? `Remove ${entity.canonical_name} from my list` : `Add ${entity.canonical_name} to my list`}
                      className={`px-2.5 py-2 text-sm ${watched ? "text-ast-gold" : "text-ast-border hover:text-ast-muted"}`}
                    >
                      ★
                    </button>
                  )}
                </li>
              );
            })}
            {rows.dead.map(({ entity }) => (
              <li key={entity.id} className="px-3 py-1.5 text-[11px] text-ast-muted border-b border-ast-border/70" data-testid="company-row-noquote">
                {entity.ticker} · {entity.canonical_name} · no quote right now
              </li>
            ))}
          </ul>
        )}
      </div>
      <p className="px-3 py-2 text-[10px] text-ast-muted">
        Prices in each listing&apos;s own currency. Numbers on the right count stories from the last 7 days.
      </p>
    </div>
  );
}

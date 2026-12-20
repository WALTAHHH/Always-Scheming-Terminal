"use client";

import { useState, useMemo, useEffect, useRef, useCallback } from "react";
import { useSearchParams, useRouter, usePathname } from "next/navigation";
import type { FeedItem } from "@/lib/database.types";
import type { FilterState } from "./FilterBar";
import { FilterBar, EMPTY_FILTERS } from "./FilterBar";
import { ClusterRow } from "./ClusterRow";
import { clusterItems } from "@/lib/cluster";
import { scoreCluster } from "@/lib/importance";
import { groupByDate } from "@/lib/feed-grouping";
import { WATCHLIST_CHANGED_EVENT } from "@/lib/watchlist";
import {
  WATCHLIST_VIEW_KEY,
  countNewSince,
  itemMatchesWatchlist,
  loadWatchedNames,
  previousWatchlistLook,
  type WatchlistLoad,
} from "@/lib/feed-watchlist";

// Parse filters from URL search params
export function parseFiltersFromParams(params: URLSearchParams): FilterState {
  return {
    sources: params.getAll("source"),
    categories: params.getAll("category"),
    platforms: params.getAll("platform"),
    themes: params.getAll("theme"),
    companies: params.getAll("company"),
    segments: params.getAll("seg"),
    search: params.get("q") || "",
    mode: (params.get("mode") as "and" | "or") || "or",
  };
}

// Serialize filters to URL search params
function filtersToParams(filters: FilterState): URLSearchParams {
  const params = new URLSearchParams();
  filters.sources.forEach(s => params.append("source", s));
  filters.categories.forEach(c => params.append("category", c));
  filters.platforms.forEach(p => params.append("platform", p));
  filters.themes.forEach(t => params.append("theme", t));
  filters.companies.forEach(c => params.append("company", c));
  filters.segments.forEach(s => params.append("seg", s));
  if (filters.search) params.set("q", filters.search);
  if (filters.mode !== "or") params.set("mode", filters.mode);
  return params;
}

export type SortMode = "recent" | "importance";

interface FeedProps {
  items: FeedItem[];
  sources: { name: string }[];
  hasMore?: boolean;
  loadingMore?: boolean;
  loadMoreError?: boolean;
  onLoadMore?: () => void;
  onRetry?: () => void;
  filters?: FilterState;
  onFiltersChange?: (f: FilterState) => void;
  /** True while the first-load "your segments" default filter is in effect. */
  segmentsDefaultApplied?: boolean;
  /** Clears that default filter and remembers the choice for the session. */
  onClearSegmentsDefault?: () => void;
  /** True while the first-load "your interests" default (theme filter) is in effect. */
  interestsDefaultApplied?: boolean;
  /** Clears the interests default and remembers the choice for the session. */
  onClearInterestsDefault?: () => void;
  /** Desktop only: hides the feed column (signals take the full width). */
  onHide?: () => void;
  /**
   * Which screen edge the feed column sits on: sets the Hide arrow, and the
   * filter drawer's edge tab shows only on the left.
   */
  hideEdge?: "left" | "right";
}

/** "Mon 9:58 PM" for the watchlist's "new since" line, in the viewer's time zone. */
function formatLastSeen(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "earlier";
  return d.toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" });
}

/** One removable chip per active filter value, in drawer order. */
export function activeFilterChips(
  filters: FilterState,
  opts: { hideThemes?: boolean; hideSegments?: boolean } = {}
): { key: keyof FilterState; value: string; label: string }[] {
  const chips: { key: keyof FilterState; value: string; label: string }[] = [];
  const add = (key: keyof FilterState, values: string[]) =>
    Array.from(new Set(values)).forEach((value) => chips.push({ key, value, label: value }));
  add("sources", filters.sources);
  add("categories", filters.categories);
  add("platforms", filters.platforms);
  if (!opts.hideThemes) add("themes", filters.themes);
  add("companies", filters.companies);
  if (!opts.hideSegments) add("segments", filters.segments);
  if (filters.search) chips.push({ key: "search", value: filters.search, label: `"${filters.search}"` });
  return chips;
}

export function removeFilterValue(filters: FilterState, key: keyof FilterState, value: string): FilterState {
  if (key === "search") return { ...filters, search: "" };
  const current = filters[key];
  if (!Array.isArray(current)) return filters;
  return { ...filters, [key]: current.filter((v) => v !== value) };
}

/**
 * Compute tag counts from the actual loaded items.
 * aliasMap: alias (lowercase) → canonical_name — normalizes company tag variants
 * companySegmentMap: alias/canonical (lowercase) → entities.segment — feeds the
 *   Segment dimension's option counts without a separate round-trip.
 */
function computeTagCounts(
  items: FeedItem[],
  aliasMap?: Map<string, string>,
  companySegmentMap?: Map<string, string>
): Record<string, Record<string, number>> {
  const counts: Record<string, Record<string, number>> = {
    _sources: {},
  };

  for (const item of items) {
    const sourceName = item.sources?.name;
    if (sourceName) {
      counts._sources[sourceName] = (counts._sources[sourceName] || 0) + 1;
    }

    const tags = (item.tags as Record<string, string[]>) || {};
    for (const [dim, values] of Object.entries(tags)) {
      if (!Array.isArray(values)) continue;
      if (!counts[dim]) counts[dim] = {};
      for (const v of values) {
        // Normalize company tags through alias map to deduplicate variants
        const normalized = (dim === "company" && aliasMap)
          ? (aliasMap.get(v.toLowerCase()) ?? v)
          : v;
        counts[dim][normalized] = (counts[dim][normalized] || 0) + 1;

        // Roll company tags up to their segment for the Segment filter counts.
        if (dim === "company" && companySegmentMap) {
          const segment = companySegmentMap.get(v.toLowerCase());
          if (segment) {
            if (!counts._segments) counts._segments = {};
            counts._segments[segment] = (counts._segments[segment] || 0) + 1;
          }
        }
      }
    }
  }

  return counts;
}

/** Pages that add fewer matches than this count as "dry" for infinite scroll. */
const MIN_MATCHES_PER_PAGE = 3;
/** Dry pages in a row before infinite scroll stops and asks. */
export const MAX_DRY_AUTO_LOADS = 2;

/** Short date of the oldest loaded story ("Dec 2"), or null. */
export function oldestLoadedDate(items: FeedItem[]): string | null {
  let min: number | null = null;
  for (const item of items) {
    const raw = item.published_at || item.ingested_at;
    if (!raw) continue;
    const t = new Date(raw).getTime();
    if (Number.isFinite(t) && (min === null || t < min)) min = t;
  }
  if (min === null) return null;
  return new Date(min).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

export function matchesFilter(
  item: FeedItem,
  filters: FilterState,
  companySegments?: Map<string, string>
): boolean {
  const tags = (item.tags as Record<string, string[]>) || {};
  const sourceName = item.sources?.name || "";

  const checks: boolean[] = [];

  for (const s of filters.sources) {
    checks.push(sourceName === s);
  }

  const itemCats = tags.category || [];
  for (const c of filters.categories) {
    checks.push(itemCats.includes(c));
  }

  const itemPlats = tags.platform || [];
  for (const p of filters.platforms) {
    checks.push(itemPlats.includes(p));
  }

  const itemThemes = tags.theme || [];
  for (const t of filters.themes) {
    checks.push(itemThemes.includes(t));
  }

  const itemCompanies = tags.company || [];
  for (const c of filters.companies) {
    checks.push(itemCompanies.includes(c));
  }

  // Segment filter: an item matches a segment when any of its company tags
  // resolves (via the company→segment map) to that segment. Skipped entirely
  // when the map isn't loaded yet, so no constraint is applied until it is.
  if (filters.segments.length > 0 && companySegments && companySegments.size > 0) {
    const itemSegments = new Set<string>();
    for (const company of itemCompanies) {
      const segment = companySegments.get(company.toLowerCase());
      if (segment) itemSegments.add(segment);
    }
    for (const segment of filters.segments) {
      checks.push(itemSegments.has(segment));
    }
  }

  if (filters.search) {
    const q = filters.search.toLowerCase();
    checks.push(
      item.title.toLowerCase().includes(q) ||
        (item.body || "").toLowerCase().includes(q)
    );
  }

  if (checks.length === 0) return true;

  return filters.mode === "and"
    ? checks.every(Boolean)
    : checks.some(Boolean);
}

function DateGroupHeader({
  label,
  storyCount,
  articleCount,
  isCollapsed,
  onToggle,
}: {
  label: string;
  storyCount: number;
  articleCount: number;
  isCollapsed: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      onClick={onToggle}
      className="sticky top-11 z-30 bg-ast-bg/95 backdrop-blur-sm border-b border-ast-border px-3 py-2 flex items-center gap-2 w-full text-left hover:bg-ast-mint/5 transition-colors group"
    >
      <span className="text-ast-accent text-xs font-semibold tracking-wide uppercase">
        {label}
      </span>
      <span className="text-ast-muted text-[10px]">
        {storyCount} {storyCount === 1 ? "story" : "stories"}
        <span className="hidden sm:inline">
          {articleCount > storyCount && (
            <span> · {articleCount} articles</span>
          )}
        </span>
      </span>
      <span className="ml-auto text-ast-muted text-[10px] group-hover:text-ast-text transition-colors">
        {isCollapsed ? '▶' : '▼'}
      </span>
    </button>
  );
}

export function Feed({ items, sources, hasMore, loadingMore, loadMoreError, onLoadMore, onRetry, filters: externalFilters, onFiltersChange, segmentsDefaultApplied, onClearSegmentsDefault, interestsDefaultApplied, onClearInterestsDefault, onHide, hideEdge = "left" }: FeedProps) {
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  
  // Initialize filters from URL params
  const [internalFilters, setInternalFilters] = useState<FilterState>(() => 
    parseFiltersFromParams(searchParams)
  );

  // Use external filters if provided (controlled mode), otherwise internal
  const filters = externalFilters ?? internalFilters;
  const setFilters = useCallback((f: FilterState) => {
    setInternalFilters(f);
    onFiltersChange?.(f);
  }, [onFiltersChange]);

  const [sortMode, setSortMode] = useState<SortMode>("importance");
  const [filterDrawerOpen, setFilterDrawerOpen] = useState(false);
  const sentinelRef = useRef<HTMLDivElement>(null);

  // Entity alias map for company tag normalization (alias lowercase → canonical_name)
  const [entityAliasMap, setEntityAliasMap] = useState<Map<string, string>>(new Map());
  // Lowercased alias / canonical_name → entities.segment, for the Segment filter.
  const [companySegmentMap, setCompanySegmentMap] = useState<Map<string, string>>(new Map());
  useEffect(() => {
    fetch("/api/v1/entity-aliases")
      .then((r) => r.ok ? r.json() : null)
      .then((json) => {
        if (!json) return;
        const aliases = json.aliases as Record<string, string> | undefined;
        const segments = json.segments as Record<string, string> | undefined;
        if (aliases) {
          setEntityAliasMap(new Map(Object.entries(aliases)));
        }
        if (aliases || segments) {
          // Resolve both alias→segment (via canonical) and canonical→segment so
          // a company tag matches whichever form the tagger stored.
          const map = new Map<string, string>();
          if (aliases) {
            for (const [aliasLower, canonical] of Object.entries(aliases)) {
              const segment = segments?.[canonical];
              if (segment) map.set(aliasLower, segment);
            }
          }
          if (segments) {
            for (const [canonical, segment] of Object.entries(segments)) {
              map.set(canonical.toLowerCase(), segment);
            }
          }
          setCompanySegmentMap(map);
        }
      })
      .catch(() => {});
  }, []);
  
  // Collapsible date sections
  const [collapsedDates, setCollapsedDates] = useState<Set<string>>(new Set());
  
  const toggleDate = (label: string) => {
    setCollapsedDates(prev => {
      const next = new Set(prev);
      next.has(label) ? next.delete(label) : next.add(label);
      return next;
    });
  };
  
  // Update URL when filters change (debounced)
  const updateUrlRef = useRef<NodeJS.Timeout | null>(null);
  useEffect(() => {
    // Skip on initial mount if filters match URL
    const urlFilters = parseFiltersFromParams(searchParams);
    const filtersMatch = JSON.stringify(filters) === JSON.stringify(urlFilters);
    if (filtersMatch) return;
    
    // Debounce URL updates to avoid rapid history pushes
    if (updateUrlRef.current) clearTimeout(updateUrlRef.current);
    updateUrlRef.current = setTimeout(() => {
      const params = filtersToParams(filters);
      const newUrl = params.toString() ? `${pathname}?${params}` : pathname;
      router.replace(newUrl, { scroll: false });
    }, 300);
    
    return () => { if (updateUrlRef.current) clearTimeout(updateUrlRef.current); };
  }, [filters, pathname, router, searchParams]);


  const tagCounts = useMemo(
    () => computeTagCounts(items, entityAliasMap, companySegmentMap),
    [items, entityAliasMap, companySegmentMap]
  );

  // ── Watchlist view ──────────────────────────────────────────────────────
  // Narrows the feed to companies the user follows. Remembered on this device
  // (the phone PWA reopens in it); shown by the pressed WATCHLIST button and a
  // status line under the toolbar.
  const [watchOnly, setWatchOnlyState] = useState(false);
  const [watchlist, setWatchlist] = useState<WatchlistLoad | null>(null);
  // The previous visit's time; drives "N new since you last looked".
  const [lastSeen, setLastSeen] = useState<string | null>(null);
  // Narrow only once the list has loaded; signed out or a failed load shows
  // the whole feed with a note instead of an empty page.
  const watchApplied = watchOnly && watchlist?.status === "ok";
  const watchedNames = useMemo(
    () => (watchlist?.status === "ok" ? watchlist.names : new Set<string>()),
    [watchlist]
  );

  const setWatchOnly = useCallback((on: boolean) => {
    setWatchOnlyState(on);
    if (on) setLastSeen(previousWatchlistLook());
    try {
      if (on) localStorage.setItem(WATCHLIST_VIEW_KEY, "1");
      else localStorage.removeItem(WATCHLIST_VIEW_KEY);
    } catch {
      // localStorage unavailable — the view still works for this page load.
    }
  }, []);

  useEffect(() => {
    let on = false;
    try {
      on = localStorage.getItem(WATCHLIST_VIEW_KEY) === "1";
    } catch {
      // ignore
    }
    // `?watch=1` turns the view on once and is then dropped from the URL, so
    // switching the view off is not undone by a reload.
    if (searchParams.get("watch") === "1") {
      on = true;
      const rest = new URLSearchParams(searchParams.toString());
      rest.delete("watch");
      const qs = rest.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    }
    if (on) setWatchOnly(true);
    // Read once on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // `?watch=1` can also arrive while the feed is already mounted (the account
  // menu's "My watchlist" link on the feed page). Turn the view on then too.
  const watchParam = searchParams.get("watch");
  const sawWatchParamOnMount = useRef(watchParam === "1");
  useEffect(() => {
    if (watchParam !== "1") return;
    if (sawWatchParamOnMount.current) {
      sawWatchParamOnMount.current = false;
      return;
    }
    setWatchOnly(true);
    const rest = new URLSearchParams(searchParams.toString());
    rest.delete("watch");
    const qs = rest.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [watchParam]);

  // Load the watchlist only while the view is on, and again when a follow or
  // unfollow happens. A request counter drops answers that arrive out of order.
  useEffect(() => {
    if (!watchOnly) return;
    let latest = 0;
    let cancelled = false;
    const load = () => {
      const id = ++latest;
      loadWatchedNames().then((res) => {
        if (!cancelled && id === latest) setWatchlist(res);
      });
    };
    load();
    window.addEventListener(WATCHLIST_CHANGED_EVENT, load);
    return () => {
      cancelled = true;
      window.removeEventListener(WATCHLIST_CHANGED_EVENT, load);
    };
  }, [watchOnly]);

  const filtered = useMemo(
    () =>
      items.filter(
        (item) =>
          matchesFilter(item, filters, companySegmentMap) &&
          (!watchApplied || itemMatchesWatchlist(item, watchedNames, entityAliasMap))
      ),
    [items, filters, companySegmentMap, watchApplied, watchedNames, entityAliasMap]
  );
  // Filters run over the stories already loaded. When they match few or none
  // of them, the scroll sentinel stays on screen and infinite scroll would page
  // through the whole archive, flashing the loading skeleton the whole time.
  // So auto-loading stops after a few pages that bring in almost no matches,
  // and the reader decides whether to search further back.
  const [dryLoads, setDryLoads] = useState(0);
  // Only a page appended at the end (an older page) counts; new stories
  // prepended by the "N new" banner do not.
  const lastItemId = items.length > 0 ? items[items.length - 1].id : null;
  const lastCounts = useRef({ items: items.length, matches: filtered.length, lastId: lastItemId });
  useEffect(() => {
    const prev = lastCounts.current;
    lastCounts.current = { items: items.length, matches: filtered.length, lastId: lastItemId };
    if (items.length > prev.items && lastItemId !== prev.lastId) {
      const gained = filtered.length - prev.matches;
      setDryLoads((n) => (gained >= MIN_MATCHES_PER_PAGE ? 0 : n + 1));
    }
  }, [items.length, filtered.length, lastItemId]);
  useEffect(() => {
    setDryLoads(0);
  }, [filters, watchApplied]);
  const autoLoadPaused = dryLoads >= MAX_DRY_AUTO_LOADS;
  const oldestLoaded = useMemo(() => oldestLoadedDate(items), [items]);

  // Intersection observer for infinite scroll
  useEffect(() => {
    if (!onLoadMore || !hasMore || loadMoreError || autoLoadPaused) return;

    const sentinel = sentinelRef.current;
    if (!sentinel) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting && !loadingMore) {
          onLoadMore();
        }
      },
      { rootMargin: "100px" } // tighter margin — avoids rapid-fire on filtered short lists
    );

    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [onLoadMore, hasMore, loadingMore, loadMoreError, autoLoadPaused]);

  const newSinceLastLook = useMemo(
    () => (watchApplied ? countNewSince(filtered, lastSeen) : 0),
    [watchApplied, filtered, lastSeen]
  );

  // Cluster filtered items and compute importance scores
  const clusters = useMemo(() => {
    const raw = clusterItems(filtered);
    return raw.map((c) => ({
      ...c,
      importanceScore: scoreCluster(c),
    }));
  }, [filtered]);

  // Group by date - only compute after mount to avoid hydration mismatch
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  
  const groups = useMemo(() => {
    if (!mounted) return [{ label: "Loading...", clusters: [] }];
    return groupByDate(clusters);
  }, [clusters, mounted]);

  // Sort within each date group
  const sortedGroups = useMemo(
    () =>
      groups.map((g) => ({
        ...g,
        clusters: [...g.clusters].sort((a, b) => {
          if (sortMode === "importance") {
            const diff = (b.importanceScore ?? 0) - (a.importanceScore ?? 0);
            if (diff !== 0) return diff;
            // Fall back to chronological for same importance
            const aTime = a.lead.published_at ? new Date(a.lead.published_at).getTime() : 0;
            const bTime = b.lead.published_at ? new Date(b.lead.published_at).getTime() : 0;
            return bTime - aTime;
          }
          // "recent" — chronological within date group (newest first)
          const aTime = a.lead.published_at ? new Date(a.lead.published_at).getTime() : 0;
          const bTime = b.lead.published_at ? new Date(b.lead.published_at).getTime() : 0;
          return bTime - aTime;
        }),
      })),
    [groups, sortMode]
  );

  // A default chip needs its Clear handler; without one the values show as
  // plain removable chips instead.
  const showInterestsChip = !!interestsDefaultApplied && !!onClearInterestsDefault;
  const showSegmentsChip = !!segmentsDefaultApplied && !!onClearSegmentsDefault;
  const chips = activeFilterChips(filters, {
    hideThemes: showInterestsChip,
    hideSegments: showSegmentsChip,
  });
  const activeCount =
    chips.length +
    (showInterestsChip ? filters.themes.length : 0) +
    (showSegmentsChip ? filters.segments.length : 0);
  const showChipRow = chips.length > 0 || showInterestsChip || showSegmentsChip;

  // Clear everything, and remember that the profile defaults were dismissed so
  // they do not come back on the next render or navigation this session.
  const clearAllFilters = () => {
    if (interestsDefaultApplied) onClearInterestsDefault?.();
    if (segmentsDefaultApplied) onClearSegmentsDefault?.();
    setFilters(EMPTY_FILTERS);
    setWatchOnly(false);
  };

  const totalArticles = filtered.length;
  const totalStories = clusters.length;
  const multiSourceCount = clusters.filter((c) => c.isMultiSource).length;

  return (
    <>
      <FilterBar
        sources={sources}
        tagCounts={tagCounts}
        filters={filters}
        onFilterChange={setFilters}
        open={filterDrawerOpen}
        onOpenChange={setFilterDrawerOpen}
        showEdgeTab={hideEdge === "left"}
      />
      <div className="max-w-5xl mx-auto px-3 sm:px-4 py-2">
        {/* Stats bar */}
        <div className="text-ast-muted text-xs mb-2 px-1 sm:px-3 flex items-center gap-2 sm:gap-3">
          <span className="hidden sm:inline text-xs">
            {totalArticles} articles → {totalStories} stories
          </span>
          {multiSourceCount > 0 && (
            <span className="text-ast-gold hidden sm:inline" title="Multiple sources covered this story">
              {multiSourceCount} clustered
            </span>
          )}
          <div className="flex-1" />
          {/* Watchlist view toggle */}
          <button
            type="button"
            onClick={() => setWatchOnly(!watchOnly)}
            aria-pressed={watchOnly}
            aria-label="Watchlist view: only companies you follow"
            data-testid="feed-watchlist-button"
            className={`flex items-center gap-1 rounded border px-2 sm:px-2.5 py-1 text-[10px] font-semibold tracking-wide transition-colors flex-shrink-0 ${
              watchOnly
                ? "border-ast-gold/50 bg-ast-gold/15 text-ast-gold"
                : "border-ast-border text-ast-muted hover:text-ast-text hover:bg-ast-surface/50"
            }`}
          >
            <span aria-hidden="true">★</span>
            <span>WATCHLIST</span>
          </button>
          {/* Filter button — every width; the drawer's pull tab is desktop-only */}
          <button
            type="button"
            onClick={() => setFilterDrawerOpen(true)}
            aria-label={activeCount > 0 ? `Filters, ${activeCount} active` : "Filters and search"}
            data-testid="feed-filter-button"
            className={`flex items-center gap-1.5 rounded border px-2 sm:px-2.5 py-1 text-[10px] font-semibold tracking-wide transition-colors flex-shrink-0 ${
              activeCount > 0
                ? "border-ast-accent/50 bg-ast-accent/10 text-ast-accent"
                : "border-ast-border text-ast-muted hover:text-ast-text hover:bg-ast-surface/50"
            }`}
          >
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <line x1="4" y1="6" x2="20" y2="6"/><line x1="8" y1="12" x2="16" y2="12"/><line x1="10" y1="18" x2="14" y2="18"/>
            </svg>
            FILTER{activeCount > 0 ? ` · ${activeCount}` : ""}
          </button>
          {/* Sort toggle */}
          <div className="flex items-center border border-ast-border rounded overflow-hidden flex-shrink-0">
            <button
              onClick={() => setSortMode("importance")}
              aria-pressed={sortMode === "importance"}
              className={`px-2 sm:px-2.5 py-1 text-[10px] tracking-wide transition-colors ${
                sortMode === "importance"
                  ? "bg-ast-gold/25 text-ast-gold font-bold"
                  : "text-ast-muted font-semibold hover:text-ast-text hover:bg-ast-surface/50"
              }`}
            >
              TOP
            </button>
            <div className="w-px h-4 bg-ast-border" />
            <button
              onClick={() => setSortMode("recent")}
              aria-pressed={sortMode === "recent"}
              className={`px-2 sm:px-2.5 py-1 text-[10px] tracking-wide transition-colors ${
                sortMode === "recent"
                  ? "bg-ast-accent/25 text-ast-accent font-bold"
                  : "text-ast-muted font-semibold hover:text-ast-text hover:bg-ast-surface/50"
              }`}
            >
              LATEST
            </button>
          </div>
          {onHide && (
            <button
              type="button"
              onClick={onHide}
              title="Hide feed (signals only)"
              aria-label="Hide feed"
              data-testid="feed-hide-button"
              className="hidden sm:inline-flex items-center gap-1 text-[10px] text-ast-muted hover:text-ast-text px-2 py-1 rounded border border-transparent hover:border-ast-border transition-colors flex-shrink-0"
            >
              {hideEdge === "left" ? "⇤ Hide" : "Hide ⇥"}
            </button>
          )}
        </div>

        {/* Active filters — one removable chip per value. Defaults that came
            from the profile show as one chip each, so it is clear why the feed
            is narrowed and one tap undoes it. */}
        {showChipRow && (
          // Phones: one line that scrolls sideways, so any number of filters
          // costs one row of height. Wider screens wrap.
          <div
            className="mb-2 px-1 sm:px-3 flex flex-nowrap sm:flex-wrap items-center gap-1.5 overflow-x-auto sm:overflow-visible [scrollbar-width:none] [&>*]:shrink-0"
            data-testid="active-filter-chips"
          >
            {activeCount > 1 && (
              <button
                type="button"
                onClick={clearAllFilters}
                className="px-1 text-[10px] text-ast-pink hover:text-ast-pink/80 transition-colors whitespace-nowrap"
              >
                Clear all
              </button>
            )}
            {showInterestsChip && (
              <button
                type="button"
                onClick={onClearInterestsDefault}
                data-testid="interests-default-chip"
                className="whitespace-nowrap flex items-center gap-1 rounded-full border border-ast-accent/40 bg-ast-accent/10 px-2 py-0.5 text-[10px] text-ast-accent hover:bg-ast-accent/20 transition-colors"
              >
                Filtered to your interests · Clear
              </button>
            )}
            {showSegmentsChip && (
              <button
                type="button"
                onClick={onClearSegmentsDefault}
                data-testid="segments-default-chip"
                className="whitespace-nowrap flex items-center gap-1 rounded-full border border-ast-accent/40 bg-ast-accent/10 px-2 py-0.5 text-[10px] text-ast-accent hover:bg-ast-accent/20 transition-colors"
              >
                Filtered to your segments · Clear
              </button>
            )}
            {chips.map((chip) => (
              <button
                key={`${chip.key}:${chip.value}`}
                type="button"
                onClick={() => setFilters(removeFilterValue(filters, chip.key, chip.value))}
                aria-label={`Remove filter ${chip.label}`}
                className="flex items-center gap-1 rounded-full border border-ast-border bg-ast-surface px-2 py-0.5 text-[10px] text-ast-text hover:border-ast-pink/50 hover:text-ast-pink transition-colors max-w-[14rem] whitespace-nowrap"
              >
                <span className="truncate">{chip.label}</span>
                <span aria-hidden="true">×</span>
              </button>
            ))}
          </div>
        )}

        {watchOnly && watchlist && (
          <p className="mb-2 px-1 sm:px-3 text-[11px] text-ast-muted" data-testid="watchlist-status">
            {watchlist.status === "signed-out"
              ? "Sign in to use your watchlist."
              : watchlist.status === "error"
                ? "Couldn't load your watchlist, so the whole feed is showing."
                : watchedNames.size === 0
                  ? "Your watchlist is empty. Open a company and tap ★ to follow it."
                  : lastSeen
                    ? newSinceLastLook > 0
                      ? <><span className="text-ast-gold font-semibold">{newSinceLastLook} new</span> since you last looked, {formatLastSeen(lastSeen)}.</>
                      : <>Nothing new since you last looked, {formatLastSeen(lastSeen)}.</>
                    : `Stories about the ${watchedNames.size > 1 ? "companies" : "company"} you follow.`}
          </p>
        )}

        {sortedGroups.map((group) => {
          const articleCount = group.clusters.reduce(
            (sum, c) => sum + 1 + c.related.length,
            0
          );
          const isCollapsed = collapsedDates.has(group.label);
          return (
            <div key={group.label} className="mb-2">
              <DateGroupHeader
                label={group.label}
                storyCount={group.clusters.length}
                articleCount={articleCount}
                isCollapsed={isCollapsed}
                onToggle={() => toggleDate(group.label)}
              />
              {!isCollapsed && (
                <div className="divide-y divide-ast-border">
                  {group.clusters.map((cluster) => (
                    <ClusterRow key={cluster.id} cluster={cluster} />
                  ))}
                </div>
              )}
            </div>
          );
        })}
        {filtered.length === 0 && !loadingMore && (
          <div className="text-center py-16 text-ast-muted" data-testid="feed-empty-state">
            <p>
              {watchApplied && activeCount === 0
                ? "No loaded stories mention a company you follow."
                : "No items match your filters."}
            </p>
            {mounted && hasMore && oldestLoaded && (
              <p className="mt-1 text-xs">Searched stories back to {oldestLoaded}.</p>
            )}
            {(activeCount > 0 || watchOnly) && (
              <button
                type="button"
                onClick={clearAllFilters}
                className="mt-3 rounded border border-ast-accent/40 px-3 py-1 text-xs text-ast-accent hover:bg-ast-accent/10 transition-colors"
              >
                Clear filters
              </button>
            )}
          </div>
        )}

        {/* Loading skeleton when filtering with few results */}
        {filtered.length === 0 && loadingMore && (
          <div className="space-y-3 py-4 animate-pulse">
            {[...Array(5)].map((_, i) => (
              <div key={i} className="border border-ast-border rounded-lg p-4">
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded bg-ast-surface" />
                  <div className="flex-1 space-y-2">
                    <div className="h-4 w-3/4 bg-ast-surface rounded" />
                    <div className="h-3 w-1/2 bg-ast-surface/50 rounded" />
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Infinite scroll sentinel */}
        {hasMore && (
          <div ref={sentinelRef} className="py-6 text-center">
            {loadMoreError ? (
              <div className="flex flex-col items-center gap-2">
                <span className="text-ast-muted text-xs">Failed to load more articles</span>
                {onRetry && (
                  <button
                    onClick={onRetry}
                    className="text-[11px] text-ast-accent hover:text-ast-text border border-ast-accent/40 hover:border-ast-text/40 rounded px-3 py-1 transition-colors"
                  >
                    Retry
                  </button>
                )}
              </div>
            ) : autoLoadPaused && !loadingMore ? (
              <button
                type="button"
                onClick={onLoadMore}
                className="rounded border border-ast-accent/40 px-3 py-1 text-xs text-ast-accent hover:bg-ast-accent/10 transition-colors"
                data-testid="feed-search-older"
              >
                Search older stories{oldestLoaded ? ` (before ${oldestLoaded})` : ""}
              </button>
            ) : loadingMore ? (
              <div className="flex items-center justify-center gap-2">
                <span className="inline-block w-3 h-3 border-2 border-ast-accent/30 border-t-ast-accent rounded-full animate-spin" />
                <span className="text-ast-muted text-xs">Loading more…</span>
              </div>
            ) : (
              <span className="text-ast-border/40 text-xs">·</span>
            )}
          </div>
        )}

        {!hasMore && filtered.length > 0 && (
          <div className="py-8 text-center text-ast-muted/40 text-xs">
            End of feed
          </div>
        )}
      </div>
    </>
  );
}

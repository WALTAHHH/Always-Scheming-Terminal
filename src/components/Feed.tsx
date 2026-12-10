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

export function Feed({ items, sources, hasMore, loadingMore, loadMoreError, onLoadMore, onRetry, filters: externalFilters, onFiltersChange, segmentsDefaultApplied, onClearSegmentsDefault }: FeedProps) {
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

  // Intersection observer for infinite scroll
  useEffect(() => {
    if (!onLoadMore || !hasMore || loadMoreError) return;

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
  }, [onLoadMore, hasMore, loadingMore, loadMoreError]);

  const tagCounts = useMemo(
    () => computeTagCounts(items, entityAliasMap, companySegmentMap),
    [items, entityAliasMap, companySegmentMap]
  );

  const filtered = useMemo(
    () => items.filter((item) => matchesFilter(item, filters, companySegmentMap)),
    [items, filters, companySegmentMap]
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

  const hasActiveFilters =
    filters.sources.length > 0 ||
    filters.categories.length > 0 ||
    filters.platforms.length > 0 ||
    filters.themes.length > 0 ||
    filters.companies.length > 0 ||
    filters.segments.length > 0 ||
    filters.search.length > 0;

  const totalArticles = filtered.length;
  const totalStories = clusters.length;
  const multiSourceCount = clusters.filter((c) => c.isMultiSource).length;

  return (
    <>
      <FilterBar sources={sources} tagCounts={tagCounts} onFilterChange={setFilters} />
      <div className="max-w-5xl mx-auto px-3 sm:px-4 py-2">
        {/* Stats bar */}
        <div className="text-ast-muted text-xs mb-2 px-1 sm:px-3 flex items-center gap-2 sm:gap-3">
          <span className="text-[10px] sm:text-xs">
            {totalArticles} articles → {totalStories} stories
          </span>
          {multiSourceCount > 0 && (
            <span className="text-ast-gold hidden sm:inline" title="Multiple sources covered this story">
              {multiSourceCount} clustered
            </span>
          )}
          <div className="flex-1" />
          {/* Default segment filter chip — visible only while the first-load
              default is applied by us, not when the user picked it manually. */}
          {segmentsDefaultApplied && onClearSegmentsDefault && (
            <button
              onClick={onClearSegmentsDefault}
              data-testid="segments-default-chip"
              className="flex items-center gap-1 rounded-full border border-ast-accent/40 bg-ast-accent/10 px-2 py-0.5 text-[10px] text-ast-accent hover:bg-ast-accent/20 transition-colors flex-shrink-0"
            >
              Filtered to your segments · Clear
            </button>
          )}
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
              SIGNAL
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
        </div>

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
          <div className="text-center py-16 text-ast-muted">
            No items match your filters.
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

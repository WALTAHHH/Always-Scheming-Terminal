"use client";

import { useState, useEffect, useCallback, useRef, useMemo } from "react";
import { useSearchParams } from "next/navigation";
import type { FeedItem } from "@/lib/database.types";
import { Feed, matchesFilter, parseFiltersFromParams } from "./Feed";
import type { FilterState } from "./FilterBar";
import { NewItemsBanner } from "./NewItemsBanner";
import { SignalPanel, type SourceFilter } from "./SignalPanel";
import { CompanyTray } from "./CompanyTray";
import { CompanyDrawerPortal, setGlobalItems } from "./CompanyDrawer";
import { CompanyTrayBoundary } from "./ErrorBoundary";
import { clusterItems } from "@/lib/cluster";
import { MobileSwipeView } from "./MobileSwipeView";
import {
  hasExplicitFilterParams,
  resolveDefaultSegments,
  SEGMENTS_DEFAULT_DISMISSED_KEY,
  INTERESTS_DEFAULT_DISMISSED_KEY,
} from "@/lib/segment-filter";

interface LiveFeedProps {
  initialItems: FeedItem[];
  initialHasMore: boolean;
  sources: { name: string }[];
}

const POLL_INTERVAL = 60_000;
const PAGE_SIZE = 50;
const MIN_PANE_WIDTH = 20;
const MAX_PANE_WIDTH = 80;
const MIN_PANE_HEIGHT = 15;
const MAX_PANE_HEIGHT = 85;
const STORAGE_KEY_HORIZONTAL = "ast-split-horizontal";
const STORAGE_KEY_VERTICAL = "ast-split-vertical";
const STORAGE_KEY_PANELS = "ast-panel-visibility";

interface PanelVisibility {
  feed: boolean;
  signal: boolean;
}

// Desktop layout is a deliberate three-state model. The tab bar shows one pill
// per state and the active pill always reflects the true state — there is no
// "fallback to feed" guess. `split` (both panes side by side) is the default and
// matches the pre-existing first-load view.
export type LayoutMode = "feed" | "signal" | "split";
export const LAYOUT_STORAGE_KEY = "ast.layout";
export const DEFAULT_LAYOUT: LayoutMode = "split";

// Coerce a persisted value into a valid LayoutMode (anything unknown → default).
export function parseLayout(value: string | null): LayoutMode {
  return value === "feed" || value === "signal" || value === "split"
    ? value
    : DEFAULT_LAYOUT;
}

// ── deep-link query params ──────────────────────────────────────────────────
// The weekly digest's CTA lands on `/?view=signals&filter=watchlist`. Both
// params are allowlisted here and parsed client-side only: unknown/missing
// values are ignored (no server trust, no effect when absent), so a hostile
// link cannot select an arbitrary layout or filter.
export function parseViewParam(value: string | null): LayoutMode | null {
  if (value === "feed") return "feed";
  if (value === "signal" || value === "signals") return "signal";
  if (value === "split") return "split";
  return null;
}

const FILTER_VALUES: readonly SourceFilter[] = ["all", "deals", "watchlist"];

export function parseFilterParam(value: string | null): SourceFilter | null {
  // The panel's old Analysis and News chips are gone; links that still carry
  // them open on All.
  if (value === "analysis" || value === "news") return "all";
  return value && (FILTER_VALUES as readonly string[]).includes(value)
    ? (value as SourceFilter)
    : null;
}

// Derive which panes are visible for a given layout. Kept pure so it can be
// unit-tested without a DOM.
export function layoutToPanels(layout: LayoutMode): PanelVisibility {
  return { feed: layout !== "signal", signal: layout !== "feed" };
}

// Map the legacy `ast-panel-visibility` blob ({feed,signal}) onto the new
// three-state model so returning users keep their last choice.
export function migrateLegacyLayout(raw: string | null): LayoutMode | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (parsed && parsed.feed && parsed.signal) return "split";
    if (parsed && parsed.feed && !parsed.signal) return "feed";
    if (parsed && parsed.signal && !parsed.feed) return "signal";
  } catch {
    // ignore malformed legacy value
  }
  return null;
}

// Resolve the layout a first load should use. Precedence, highest first:
//   1. an allowlisted `?view=` deep link (the weekly digest CTA),
//   2. the user's saved `ast.layout` choice,
//   3. the legacy `ast-panel-visibility` blob (migrated forward),
//   4. DEFAULT_LAYOUT — `split`, i.e. feed and signals side by side.
// Kept pure so the precedence is unit-testable without touching localStorage;
// the caller just supplies the two raw storage values.
export function resolveInitialLayout({
  requestedView = null,
  savedLayout = null,
  legacyPanels = null,
}: {
  requestedView?: LayoutMode | null;
  savedLayout?: string | null;
  legacyPanels?: string | null;
}): LayoutMode {
  if (requestedView) return requestedView;
  if (savedLayout !== null) return parseLayout(savedLayout);
  return migrateLegacyLayout(legacyPanels) ?? DEFAULT_LAYOUT;
}

// Detect mobile/PWA for single-panel mode
function useIsMobile() {
  const [isMobile, setIsMobile] = useState(false);
  
  useEffect(() => {
    const checkMobile = () => {
      const mobile = window.innerWidth < 640; // sm breakpoint
      const pwa = window.matchMedia('(display-mode: standalone)').matches ||
                  (window.navigator as { standalone?: boolean }).standalone === true;
      setIsMobile(mobile || pwa);
    };
    
    checkMobile();
    window.addEventListener('resize', checkMobile);
    return () => window.removeEventListener('resize', checkMobile);
  }, []);
  
  return isMobile;
}

export function LiveFeed({ initialItems, initialHasMore, sources }: LiveFeedProps) {
  const [items, setItems] = useState<FeedItem[]>(initialItems);
  const [hasMore, setHasMore] = useState(initialHasMore);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState(false);
  const [newCount, setNewCount] = useState(0);
  const searchParams = useSearchParams();
  // Hydrate filter state from the URL: an explicit filter (e.g. ?seg=…,
  // ?theme=…) must survive a full page load. Without this the first render
  // would show unfiltered items and Feed's URL-sync effect would erase the
  // params 300ms later.
  const [filters, setFilters] = useState<FilterState>(() =>
    parseFiltersFromParams(searchParams)
  );
  // True only while the first-load "your segments" default filter is active —
  // drives the "Filtered to your segments · Clear" chip. Any manual filter
  // change (or Clear) turns it off.
  const [segmentsDefaultApplied, setSegmentsDefaultApplied] = useState(false);
  const [interestsDefaultApplied, setInterestsDefaultApplied] = useState(false);
  // Set when /api/feed answers 401 (session expired/absent). The endpoint is
  // session-gated now, so once we're unauthorized polling would just spam
  // failing requests — we stop quietly and keep showing the server-rendered
  // items rather than logging errors every cycle.
  const [unauthorized, setUnauthorized] = useState(false);

  // Filtered items — shared by Feed and SignalPanel so they stay in sync
  const filteredItems = useMemo(
    () => items.filter((item) => matchesFilter(item, filters)),
    [items, filters]
  );
  
  // Mobile/PWA detection for single-panel mode
  const isMobile = useIsMobile();
  
  // Layout state
  const [leftWidth, setLeftWidth] = useState(50);
  const [topHeight, setTopHeight] = useState(60);
  const [isDraggingH, setIsDraggingH] = useState(false);
  const [isDraggingV, setIsDraggingV] = useState(false);
  const leftWidthRef = useRef(50);
  const topHeightRef = useRef(60);
  // Deep-link entry (digest CTA): `?view=signals&filter=watchlist`. Both are
  // allowlisted; absent/invalid values leave the normal persisted behaviour.
  const requestedView = parseViewParam(searchParams.get("view"));
  const requestedFilter = parseFilterParam(searchParams.get("filter"));

  // Desktop layout: 'feed' | 'signal' | 'split' (default). Panes are derived
  // from this single source of truth so the tab bar can never disagree with it.
  const [layout, setLayout] = useState<LayoutMode>(requestedView ?? DEFAULT_LAYOUT);
  const { feed: showFeed, signal: showSignal } = layoutToPanels(layout);
  
  // Company tray modal state
  const [trayOpen, setTrayOpen] = useState(false);

  useEffect(() => {
    const handler = () => setTrayOpen(true);
    window.addEventListener("ast-open-company-tray", handler);
    return () => window.removeEventListener("ast-open-company-tray", handler);
  }, []);
  const containerRef = useRef<HTMLDivElement>(null);
  const rightPaneRef = useRef<HTMLDivElement>(null);
  const pendingItems = useRef<FeedItem[]>([]);
  const latestId = useRef<string | null>(
    initialItems.length > 0 ? initialItems[0].id : null
  );

  // Load saved layout
  useEffect(() => {
    const savedH = localStorage.getItem(STORAGE_KEY_HORIZONTAL);
    if (savedH) {
      const parsed = parseFloat(savedH);
      if (!isNaN(parsed) && parsed >= MIN_PANE_WIDTH && parsed <= MAX_PANE_WIDTH) {
        setLeftWidth(parsed);
      }
    }
    
    const savedV = localStorage.getItem(STORAGE_KEY_VERTICAL);
    if (savedV) {
      const parsed = parseFloat(savedV);
      if (!isNaN(parsed) && parsed >= MIN_PANE_HEIGHT && parsed <= MAX_PANE_HEIGHT) {
        setTopHeight(parsed);
      }
    }

    // A deep link wins over the remembered layout; only fall back to storage
    // when the URL did not request a valid view. With neither, this resolves to
    // DEFAULT_LAYOUT (split) — the default for a first-time desktop visitor.
    setLayout(
      resolveInitialLayout({
        requestedView,
        savedLayout: localStorage.getItem(LAYOUT_STORAGE_KEY),
        legacyPanels: localStorage.getItem(STORAGE_KEY_PANELS),
      })
    );
  }, [requestedView]);

  // Horizontal drag (left/right split)
  const handleMouseDownH = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    setIsDraggingH(true);
  }, []);

  useEffect(() => {
    if (!isDraggingH) return;

    const handleMouseMove = (e: MouseEvent) => {
      if (!containerRef.current) return;
      const rect = containerRef.current.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const percentage = (x / rect.width) * 100;
      const clamped = Math.min(Math.max(percentage, MIN_PANE_WIDTH), MAX_PANE_WIDTH);
      leftWidthRef.current = clamped;
      setLeftWidth(clamped);
    };

    const handleMouseUp = () => {
      setIsDraggingH(false);
      localStorage.setItem(STORAGE_KEY_HORIZONTAL, leftWidthRef.current.toString());
    };
    document.addEventListener("mousemove", handleMouseMove);
    document.addEventListener("mouseup", handleMouseUp);
    return () => {
      document.removeEventListener("mousemove", handleMouseMove);
      document.removeEventListener("mouseup", handleMouseUp);
    };
  }, [isDraggingH, leftWidth]);

  // Vertical drag (top/bottom split in right pane)
  const handleMouseDownV = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    setIsDraggingV(true);
  }, []);

  useEffect(() => {
    if (!isDraggingV) return;

    const handleMouseMove = (e: MouseEvent) => {
      if (!rightPaneRef.current) return;
      const rect = rightPaneRef.current.getBoundingClientRect();
      const y = e.clientY - rect.top;
      const percentage = (y / rect.height) * 100;
      const clamped = Math.min(Math.max(percentage, MIN_PANE_HEIGHT), MAX_PANE_HEIGHT);
      topHeightRef.current = clamped;
      setTopHeight(clamped);
    };

    const handleMouseUp = () => {
      setIsDraggingV(false);
      localStorage.setItem(STORAGE_KEY_VERTICAL, topHeightRef.current.toString());
    };

    document.addEventListener("mousemove", handleMouseMove);
    document.addEventListener("mouseup", handleMouseUp);
    return () => {
      document.removeEventListener("mousemove", handleMouseMove);
      document.removeEventListener("mouseup", handleMouseUp);
    };
  }, [isDraggingV, topHeight]);

  

  // Select a layout from the desktop tab bar and persist the choice.
  const selectLayout = useCallback((next: LayoutMode) => {
    setLayout(next);
    try {
      localStorage.setItem(LAYOUT_STORAGE_KEY, next);
    } catch {
      // localStorage may be unavailable (private mode / SSR) — layout still
      // applies for this session.
    }
  }, []);

  

  

  // Update global items for company drawer
  useEffect(() => {
    setGlobalItems(items);
  }, [items]);

  // Seed filters from user preferences on mount.
  //   - interests → theme filter (existing behaviour, seeded only when the user
  //     did not arrive with explicit filter state, so a shared/deep link is
  //     never overwritten).
  //   - segments  → the default "your segments" filter, applied only when the
  //     user is signed in, has ≥1 segment that maps to a real entities.segment
  //     value, arrived with no explicit filter URL param, and has not cleared
  //     the default earlier this session.
  useEffect(() => {
    // "Explicit filter state" = the user navigated in with any filter param,
    // including `seg` (a segment filter the user picked in the drawer). Once
    // the default itself has been applied it also writes `seg` to the URL, so
    // on reload this guard sees it as explicit and skips re-seeding — the
    // applied filter (and its URL param, hydrated into `filters` above)
    // persists without the chip reappearing.
    const hasExplicitFilter = hasExplicitFilterParams(searchParams);

    fetch("/api/user/preferences")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        const prefs = data?.preferences;
        if (!prefs) return;

        // Explicit filters (URL params) win over every seeded dimension.
        if (hasExplicitFilter) return;

        let dismissed = false;
        let interestsDismissed = false;
        try {
          dismissed = sessionStorage.getItem(SEGMENTS_DEFAULT_DISMISSED_KEY) === "1";
          interestsDismissed = sessionStorage.getItem(INTERESTS_DEFAULT_DISMISSED_KEY) === "1";
        } catch {
          // sessionStorage unavailable (private mode) — treat as not dismissed.
        }

        // Interests seed the theme filter, shown as a "Filtered to your
        // interests · Clear" chip so the narrowing is never silent.
        if (prefs.interests?.length && !interestsDismissed) {
          setFilters((prev) => ({ ...prev, themes: prefs.interests }));
          setInterestsDefaultApplied(true);
        }

        const mapped = resolveDefaultSegments({
          storedSegments: prefs.segments,
          hasExplicitFilter,
          dismissed,
        });
        if (mapped.length === 0) return; // empty / all-unknown → no filter, no chip

        setFilters((prev) => ({ ...prev, segments: mapped }));
        setSegmentsDefaultApplied(true);
      })
      .catch(() => {}); // silent fail — unauthenticated users, network errors
    // Read once on mount; `searchParams` is used only for the explicit-filter guard.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Clear the default segment filter and remember the choice for the session so
  // it does not reapply on re-render or navigation within the session.
  const dismissSegmentsDefault = useCallback(() => {
    try {
      sessionStorage.setItem(SEGMENTS_DEFAULT_DISMISSED_KEY, "1");
    } catch {
      // ignore — sessionStorage may be unavailable
    }
    setSegmentsDefaultApplied(false);
    setFilters((prev) => ({ ...prev, segments: [] }));
  }, []);

  const dismissInterestsDefault = useCallback(() => {
    try {
      sessionStorage.setItem(INTERESTS_DEFAULT_DISMISSED_KEY, "1");
    } catch {
      // ignore — sessionStorage may be unavailable
    }
    setInterestsDefaultApplied(false);
    setFilters((prev) => ({ ...prev, themes: [] }));
  }, []);

  // Any manual filter change (drawer toggle / Clear All) ends the "applied by
  // default" state so the chip stops claiming ownership.
  const handleFiltersChange = useCallback((f: FilterState) => {
    setFilters(f);
    setSegmentsDefaultApplied(false);
    setInterestsDefaultApplied(false);
  }, []);

  const checkForNew = useCallback(async () => {
    if (unauthorized) return;
    try {
      // Use the newest known item's published_at as a "since" cursor.
      // Fetch up to 100 to catch bursts; compare by ID to deduplicate.
      const newest = items.length > 0 ? (items[0].published_at || items[0].ingested_at) : null;
      const params = new URLSearchParams({ limit: "100" });
      if (newest) params.set("since", newest);
      const res = await fetch(`/api/feed?${params}`);
      // 401 → no session: stop polling quietly, no console output.
      if (res.status === 401) {
        setUnauthorized(true);
        return;
      }
      if (!res.ok) return;

      const data = await res.json();
      const fetched: FeedItem[] = data.items || [];

      if (fetched.length === 0) return;

      const existingIds = new Set(items.map((i) => i.id));
      const newItems = fetched.filter((i) => !existingIds.has(i.id));

      if (newItems.length > 0) {
        pendingItems.current = newItems;
        setNewCount(newItems.length);
      }
    } catch {}
  }, [items, unauthorized]);

  useEffect(() => {
    if (unauthorized) return;
    const interval = setInterval(checkForNew, POLL_INTERVAL);
    return () => clearInterval(interval);
  }, [checkForNew, unauthorized]);

  const loadNewItems = useCallback(() => {
    if (pendingItems.current.length > 0) {
      setItems((prev) => {
        const existingIds = new Set(prev.map((i) => i.id));
        const deduped = pendingItems.current.filter((i) => !existingIds.has(i.id));
        const merged = [...deduped, ...prev].sort((a, b) => {
          const aDate = a.published_at || a.ingested_at;
          const bDate = b.published_at || b.ingested_at;
          return new Date(bDate ?? 0).getTime() - new Date(aDate ?? 0).getTime();
        });
        return merged;
      });

      if (pendingItems.current.length > 0) {
        latestId.current = pendingItems.current[0].id;
      }

      pendingItems.current = [];
      setNewCount(0);
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }, []);

  const loadMore = useCallback(async () => {
    if (loadingMore || !hasMore || loadMoreError) return;

    setLoadingMore(true);
    setLoadMoreError(false);
    try {
      const oldest = items.reduce((min, item) => {
        const t = item.published_at || item.ingested_at;
        if (!min) return t;
        return t && t < min ? t : min;
      }, null as string | null);

      const params = new URLSearchParams({ limit: String(PAGE_SIZE) });
      if (oldest) params.set("before", oldest);

      const res = await fetch(`/api/feed?${params}`);
      // 401 → no session: stop the load-more path quietly (no error banner,
      // no console spam); also halts the poll loop.
      if (res.status === 401) {
        setUnauthorized(true);
        return;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);

      const data = await res.json();
      const fetched: FeedItem[] = data.items || [];

      if (fetched.length === 0) {
        setHasMore(false);
        return;
      }

      setItems((prev) => {
        const existingIds = new Set(prev.map((i) => i.id));
        const newOnes = fetched.filter((i) => !existingIds.has(i.id));
        return [...prev, ...newOnes];
      });

      setHasMore(data.hasMore ?? fetched.length === PAGE_SIZE);
    } catch {
      setLoadMoreError(true);
    } finally {
      setLoadingMore(false);
    }
  }, [items, hasMore, loadingMore, loadMoreError]);

  const retryLoad = useCallback(() => {
    setLoadMoreError(false);
    loadMore();
  }, [loadMore]);

  // Calculate layout. Panes are derived from the single `layout` state above.
  const showBothRight = false;
  
  // If only feed is visible, it takes full width.
  // If feed is hidden, the right pane takes full width.
  const effectiveLeftWidth = !showFeed ? 0 : !showSignal ? 100 : leftWidth;
  const effectiveRightWidth = !showSignal ? 0 : !showFeed ? 100 : (100 - leftWidth);

  // Global stats
  const stats = useMemo(() => {
    const sourceSet = new Set(items.map((i) => i.sources?.name).filter(Boolean));
    const clusters = clusterItems(items);
    return {
      articles: items.length,
      sources: sourceSet.size,
      stories: clusters.length,
    };
  }, [items]);

  // Mobile panels config for swipe view
  const mobilePanels = useMemo(() => [
    {
      id: "feed",
      label: "Feed",
      color: "ast-accent",
      content: (
        <Feed
          items={items}
          sources={sources}
          hasMore={hasMore}
          loadingMore={loadingMore}
          loadMoreError={loadMoreError}
          onLoadMore={loadMore}
          onRetry={retryLoad}
          filters={filters}
          onFiltersChange={handleFiltersChange}
          segmentsDefaultApplied={segmentsDefaultApplied}
          onClearSegmentsDefault={dismissSegmentsDefault}
          interestsDefaultApplied={interestsDefaultApplied}
          onClearInterestsDefault={dismissInterestsDefault}
        />
      ),
    },
    {
      id: "signal",
      label: "Signal",
      color: "ast-gold",
        content: <SignalPanel items={items} initialFilter={requestedFilter ?? "all"} />,
    },
    {
      id: "companies",
      label: "Companies",
      color: "ast-mint",
      content: (
        <CompanyTray
          items={items}
        />
      ),
    },
  ], [items, sources, hasMore, loadingMore, loadMore, requestedFilter, filters, segmentsDefaultApplied, interestsDefaultApplied, handleFiltersChange, dismissSegmentsDefault, dismissInterestsDefault]);

  // Active tab for the tab bar — always reflects the true layout, never a
  // fallback guess (the old code highlighted 'feed' whenever both panes showed).
  const activeTab = layout;

  // Mobile view
  if (isMobile) {
    return (
      <>
        <NewItemsBanner count={newCount} onClick={loadNewItems} />
        {/* Fill all remaining height below the header; no fixed 100vh offset
            (mobile header is 48px, not 6rem) so the list reaches the bottom edge.
            Safe-area inset is owned here so the bottom bar extends to the screen
            edge on devices with a home indicator — no dead strip. */}
        <div className="flex-1 min-h-0 bg-ast-surface pb-[env(safe-area-inset-bottom)]">
          <MobileSwipeView panels={mobilePanels} initialIndex={1} />
        </div>
        <CompanyDrawerPortal />
      </>
    );
  }

  // Desktop view
  return (
    <>
      <NewItemsBanner count={newCount} onClick={loadNewItems} />

      <div className="hidden sm:flex h-9 border-b border-ast-border bg-ast-bg/95 backdrop-blur-sm">
        {([
          { id: "feed", label: "FEED" },
          { id: "signal", label: "SIGNALS" },
          { id: "split", label: "SPLIT" },
        ] as const).map(({ id, label }) => (
          <button
            key={id}
            onClick={() => selectLayout(id)}
            aria-pressed={activeTab === id}
            className={`flex-1 py-2 text-[11px] font-semibold tracking-widest uppercase transition-colors ${
              activeTab === id
                ? 'bg-ast-accent/15 text-ast-accent border-b-2 border-ast-accent'
                : 'text-ast-muted hover:text-ast-text hover:bg-ast-surface/50'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <div 
        ref={containerRef}
        className={`flex h-[calc(100vh-6.5rem)] sm:h-[calc(100vh-7rem)] ${isDraggingH || isDraggingV ? "select-none" : ""}`}
      >
        {/* Left pane: Feed */}
        {showFeed && (
          <>
            <div 
              className="overflow-y-auto"
              style={{ width: isMobile ? "100%" : `${effectiveLeftWidth}%` }}
            >
              <Feed
                items={items}
                sources={sources}
                hasMore={hasMore}
                loadingMore={loadingMore}
                loadMoreError={loadMoreError}
                onLoadMore={loadMore}
                onRetry={retryLoad}
                filters={filters}
                onFiltersChange={handleFiltersChange}
                segmentsDefaultApplied={segmentsDefaultApplied}
                onClearSegmentsDefault={dismissSegmentsDefault}
                interestsDefaultApplied={interestsDefaultApplied}
                onClearInterestsDefault={dismissInterestsDefault}
              />
            </div>
            
            {/* Horizontal divider (desktop only) */}
            {showSignal && !isMobile && (
              <div
                onMouseDown={handleMouseDownH}
                className={`w-1 flex-shrink-0 cursor-col-resize border-x border-ast-border hover:bg-ast-accent/30 transition-colors ${
                  isDraggingH ? "bg-ast-accent/50" : "bg-ast-surface"
                }`}
              />
            )}
          </>
        )}
        
        {/* Right pane: Signal + Companies */}
        {showSignal && (
          <div 
            ref={rightPaneRef}
            className="flex flex-col"
            style={{ width: isMobile ? "100%" : `${effectiveRightWidth}%` }}
          >
            {/* Top: Signal */}
            {showSignal && (
              <>
                <div 
                  className="overflow-y-auto"
                  style={{ height: showBothRight ? `${topHeight}%` : "100%" }}
                >
                  <SignalPanel items={items} initialFilter={requestedFilter ?? "all"} />
                </div>
                
                {/* Vertical divider (desktop only) */}
                {showBothRight && !isMobile && (
                  <div
                    onMouseDown={handleMouseDownV}
                    className={`h-1 flex-shrink-0 cursor-row-resize border-y border-ast-border hover:bg-ast-mint/30 transition-colors ${
                      isDraggingV ? "bg-ast-mint/50" : "bg-ast-surface"
                    }`}
                  />
                )}
              </>
            )}
            
            {/* Companies panel removed — now accessible via header Markets icon as modal */}
          </div>
        )}
      </div>
      
      {/* Global stats footer */}
      <div className="h-8 px-4 border-t border-ast-border bg-ast-surface flex items-center justify-center">
        <div className="text-ast-muted text-xs flex items-center gap-3">
          <span>{stats.articles} articles</span>
          <span className="text-ast-border">·</span>
          <span>{stats.sources} sources</span>
          <span className="text-ast-border">·</span>
          <span>{stats.stories} stories</span>
        </div>
      </div>
      
      <CompanyDrawerPortal />

      {/* CompanyTray modal — triggered by header Markets icon */}
      {trayOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center"
          onClick={() => setTrayOpen(false)}
        >
          <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" />
          <div
            className="relative z-10 w-[90vw] max-w-5xl max-h-[85vh] overflow-y-auto rounded-lg border border-ast-border bg-ast-bg shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sticky top-0 flex items-center justify-between px-4 py-2 border-b border-ast-border bg-ast-bg/95 backdrop-blur-sm">
              <span className="text-xs font-semibold tracking-wider text-ast-muted uppercase">Markets</span>
              <button
                onClick={() => setTrayOpen(false)}
                className="text-ast-muted hover:text-ast-text transition-colors text-lg leading-none"
              >
                ×
              </button>
            </div>
            <CompanyTrayBoundary>
              <CompanyTray items={items} />
            </CompanyTrayBoundary>
          </div>
        </div>
      )}
    </>
  );
}

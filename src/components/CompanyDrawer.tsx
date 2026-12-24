"use client";

import React, { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { createPortal } from "react-dom";
import { fetchEntityByAlias, type EntityData } from "@/lib/entity-client";
import { fetchWatchedEntityIds } from "@/lib/watchlist";
import { notifyWatchlistChanged } from "@/lib/watchlist";
import { track } from "@/lib/analytics";
import { createAuthBrowserClient } from "@/lib/supabase";
import type { StockResponse, StockQuote, StockHistory } from "@/app/api/stock/[ticker]/route";
import { resolveUsdDisplay, type FxRate } from "@/lib/fx";
import type { FeedItem } from "@/lib/database.types";
import { controllingOwner } from "@/lib/ownership";
import CompanyOwnership from "@/components/CompanyOwnership";
import CompanyEarningsChanges from "@/components/CompanyEarningsChanges";

/** localStorage key for the persisted "Show in USD" preference. */
const SHOW_USD_STORAGE_KEY = "ast-drawer-show-usd";

// Global state for the drawer (avoids context issues with SSR)
let globalOpenCompany: ((name: string) => void) | null = null;
let globalItems: FeedItem[] = [];

/**
 * Follow/unfollow an entity, reporting the HTTP status so the star can explain
 * a failure instead of silently reverting (AST card t_7a718c60). The boolean
 * helpers in `@/lib/watchlist` swallow the status, which made a 401 and a 500
 * look identical to the user.
 */
async function toggleWatchlistEntry(
  entityId: string,
  watching: boolean
): Promise<{ ok: boolean; status: number }> {
  try {
    const res = watching
      ? await fetch("/api/v1/watchlist", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ entity_id: entityId }),
        })
      : await fetch(`/api/v1/watchlist?entity_id=${encodeURIComponent(entityId)}`, {
          method: "DELETE",
        });
    if (res.ok) {
      notifyWatchlistChanged();
      track("watchlist_changed", { action: watching ? "added" : "removed" });
    }
    return { ok: res.ok, status: res.status };
  } catch {
    // status 0 == the request never reached the server (offline/DNS).
    return { ok: false, status: 0 };
  }
}

/** User-facing text for a failed watchlist toggle, keyed off the HTTP status. */
function watchlistErrorMessage(status: number): string {
  if (status === 401) return "Sign in to update your watchlist";
  if (status === 404) return "Couldn't update watchlist — entity not found";
  if (status === 0) return "Couldn't update watchlist — network error";
  return `Couldn't update watchlist (${status})`;
}

export function setGlobalItems(items: FeedItem[]) {
  globalItems = items;
}

export function openCompanyDrawer(name: string) {
  if (globalOpenCompany) {
    globalOpenCompany(name);
  }
}

/**
 * Read the entity name out of a `?company=<canonical name>` deep link — the
 * shape the weekly digest email links to (`https://site/?company=Acme%20Games`).
 * Returns `null` when the param is absent or blank. Pure so it can be
 * unit-tested without a DOM.
 */
export function parseCompanyDeepLink(search: string): string | null {
  const value = new URLSearchParams(search).get("company");
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

type ChartRange = "1d" | "1w" | "1mo" | "3mo" | "ytd" | "1y" | "all";

const RANGE_CONFIG: Record<ChartRange, { range: string; label: string }> = {
  "1d": { range: "1d", label: "1D" },
  "1w": { range: "5d", label: "1W" },
  "1mo": { range: "1mo", label: "1M" },
  "3mo": { range: "3mo", label: "3M" },
  "ytd": { range: "ytd", label: "YTD" },
  "1y": { range: "1y", label: "1Y" },
  "all": { range: "5y", label: "ALL" },
};

// Default chart range for a freshly-opened drawer (t_21b0b117): 1 month.
// Kept as a named constant so the initial state and the per-company reset
// below can never drift apart.
const DEFAULT_CHART_RANGE: ChartRange = "1mo";

function formatCurrency(value: number, currency: string = "USD"): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency,
    minimumFractionDigits: 2,
  }).format(value);
}

/** The symbol Intl uses for a currency (falls back to "$" on an unknown code). */
function currencySymbol(currency: string): string {
  try {
    const parts = new Intl.NumberFormat("en-US", {
      style: "currency",
      currency,
      maximumFractionDigits: 0,
    }).formatToParts(0);
    return parts.find((p) => p.type === "currency")?.value ?? "$";
  } catch {
    return "$";
  }
}

function formatMarketCap(value: number, currency: string = "USD"): string {
  const symbol = currencySymbol(currency);
  if (value >= 1e12) return `${symbol}${(value / 1e12).toFixed(2)}T`;
  if (value >= 1e9) return `${symbol}${(value / 1e9).toFixed(2)}B`;
  if (value >= 1e6) return `${symbol}${(value / 1e6).toFixed(2)}M`;
  return `${symbol}${value.toFixed(0)}`;
}

function formatDateShort(dateStr: string): string {
  const date = new Date(dateStr);
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

// ── News marker sizing (CSS pixels) ──
// The chart <svg> uses viewBox="0 0 100 100" + preserveAspectRatio="none", so the
// viewBox is stretched non-uniformly to the container. Anything drawn inside it is
// scaled by (containerWidth/100, containerHeight/100) — an SVG circle therefore
// turns into an ellipse whose size depends on the drawer width. The news dots are
// rendered as HTML overlays (absolutely positioned from x/y percentages) so they
// stay true circles at a fixed pixel size at every width.
const NEWS_MARKER_IDLE_PX = 6;
const NEWS_MARKER_HOVER_PX = 9;
const NEWS_MARKER_HIT_PX = 16;
const NEWS_MARKER_OUTLINE = "#0d1117";

// ── News marker type ──
interface NewsMarker {
  date: string;
  x: number;
  y: number;
  item: FeedItem;
}

// ── Chart skeleton for loading state ──
function ChartSkeleton() {
  return (
    <div className="h-full w-full relative animate-pulse">
      <svg viewBox="0 0 100 100" className="w-full h-full" preserveAspectRatio="none">
        <path
          d="M 8,70 Q 25,65 35,50 T 55,55 T 75,40 T 92,45"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          className="text-ast-border"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      <div className="absolute inset-0 bg-gradient-to-t from-ast-bg to-transparent" />
    </div>
  );
}

interface InteractiveChartProps {
  history: StockHistory[];
  isPositive: boolean;
  currency: string;
  previousClose?: number;
  newsItems?: FeedItem[];
  onHover?: (price: number | null, date: string | null) => void;
  isLoading?: boolean;
}

function InteractiveChart({ 
  history, 
  isPositive, 
  currency, 
  previousClose,
  newsItems = [],
  onHover,
  isLoading 
}: InteractiveChartProps) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [hoverX, setHoverX] = useState<number | null>(null);
  const [activeMarker, setActiveMarker] = useState<NewsMarker | null>(null);
  const [hoveredMarkerId, setHoveredMarkerId] = useState<string | null>(null);

  // Compute chart data (always, for hooks stability)
  const padding = { top: 12, bottom: 20, left: 8, right: 8 };
  const width = 100;
  const height = 100;
  const chartWidth = width - padding.left - padding.right;
  const chartHeight = height - padding.top - padding.bottom;

  const chartData = useMemo(() => {
    if (history.length < 2) return null;
    
    const prices = history.map((h) => h.close);
    const allPrices = previousClose ? [...prices, previousClose] : prices;
    const min = Math.min(...allPrices);
    const max = Math.max(...allPrices);
    const range = max - min || 1;

    const points = prices.map((price, i) => {
      const x = padding.left + (i / (prices.length - 1)) * chartWidth;
      const y = padding.top + chartHeight - ((price - min) / range) * chartHeight;
      return { x, y, price, date: history[i].date };
    });

    const pathD = points.map((p, i) => `${i === 0 ? "M" : "L"} ${p.x},${p.y}`).join(" ");
    const color = isPositive ? "#00d4aa" : "#ff6b8a";
    const gradientId = `chartGradient-${isPositive ? "pos" : "neg"}`;
    const prevCloseY = previousClose 
      ? padding.top + chartHeight - ((previousClose - min) / range) * chartHeight
      : null;

    return { points, pathD, color, gradientId, prevCloseY, min, max };
  }, [history, isPositive, previousClose, padding.left, padding.top, chartWidth, chartHeight]);

  // Map news items to chart positions
  const newsMarkers: NewsMarker[] = useMemo(() => {
    if (!newsItems.length || !chartData) return [];
    
    const { points } = chartData;
    const markers: NewsMarker[] = [];
    
    for (const item of newsItems) {
      if (!item.published_at) continue;
      const itemDate = new Date(item.published_at).toISOString().split("T")[0];
      
      let closest = points[0];
      let minDiff = Infinity;
      for (const point of points) {
        const diff = Math.abs(new Date(point.date).getTime() - new Date(itemDate).getTime());
        if (diff < minDiff) {
          minDiff = diff;
          closest = point;
        }
      }
      
      if (minDiff <= 24 * 60 * 60 * 1000 * 2) {
        markers.push({ date: itemDate, x: closest.x, y: closest.y, item });
      }
    }
    
    return markers;
  }, [newsItems, chartData]);

  // Interpolate price at any X position
  const interpolateAtX = useCallback((xPos: number): { price: number; date: string; y: number } | null => {
    if (!chartData || chartData.points.length < 2) return null;
    const { points } = chartData;
    
    const clampedX = Math.max(padding.left, Math.min(padding.left + chartWidth, xPos));
    
    let leftIdx = 0;
    for (let i = 0; i < points.length - 1; i++) {
      if (points[i + 1].x >= clampedX) { leftIdx = i; break; }
      leftIdx = i;
    }
    
    const rightIdx = Math.min(leftIdx + 1, points.length - 1);
    const left = points[leftIdx];
    const right = points[rightIdx];
    
    if (left.x === right.x) return { price: left.price, date: left.date, y: left.y };
    
    const t = (clampedX - left.x) / (right.x - left.x);
    return {
      price: left.price + t * (right.price - left.price),
      y: left.y + t * (right.y - left.y),
      date: t < 0.5 ? left.date : right.date,
    };
  }, [chartData, padding.left, chartWidth]);

  // Early returns AFTER all hooks
  // Only show skeleton on initial load with no prior data
  if (!chartData) {
    return <ChartSkeleton />;
  }

  // If loading but we have chartData (range change), fall through to render with overlay
  const { points, pathD, color, gradientId, prevCloseY } = chartData;

  const handleMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const svg = e.currentTarget;
    const rect = svg.getBoundingClientRect();
    const xPos = ((e.clientX - rect.left) / rect.width) * width;
    
    setHoverX(xPos);
    setActiveMarker(null);
    
    const interpolated = interpolateAtX(xPos);
    if (interpolated && onHover) {
      onHover(interpolated.price, interpolated.date);
    }
  };

  const handleTouchMove = (e: React.TouchEvent<SVGSVGElement>) => {
    if (e.touches.length !== 1) return;
    const svg = e.currentTarget;
    const rect = svg.getBoundingClientRect();
    const xPos = ((e.touches[0].clientX - rect.left) / rect.width) * width;
    
    setHoverX(xPos);
    setActiveMarker(null);
    
    const interpolated = interpolateAtX(xPos);
    if (interpolated && onHover) {
      onHover(interpolated.price, interpolated.date);
    }
  };

  const handleMouseLeave = () => {
    setHoverX(null);
    setActiveMarker(null);
    if (onHover) onHover(null, null);
  };

  const handleMarkerClick = (marker: NewsMarker, e: React.MouseEvent) => {
    e.stopPropagation();
    setActiveMarker(activeMarker?.item.id === marker.item.id ? null : marker);
  };

  // Get interpolated position for hover
  const hoverData = hoverX !== null ? interpolateAtX(hoverX) : null;

  return (
    <div 
      className="h-full w-full relative select-none cursor-crosshair"
      onMouseLeave={handleMouseLeave}
    >
      {/* Loading overlay - subtle, doesn't hide chart */}
      {isLoading && (
        <div className="absolute inset-0 flex items-center justify-center bg-ast-bg/30 z-10">
          <div className="w-5 h-5 border-2 border-ast-accent border-t-transparent rounded-full animate-spin" />
        </div>
      )}
      <svg
        ref={svgRef}
        viewBox={`0 0 ${width} ${height}`}
        className={`w-full h-full transition-opacity duration-200 ${isLoading ? 'opacity-50' : ''}`}
        preserveAspectRatio="none"
        onMouseMove={handleMouseMove}
        onTouchMove={handleTouchMove}
      >
        {/* Gradient definition */}
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity="0.25" />
            <stop offset="100%" stopColor={color} stopOpacity="0" />
          </linearGradient>
        </defs>

        {/* Previous close reference line */}
        {prevCloseY !== null && (
          <line
            x1={padding.left}
            y1={prevCloseY}
            x2={width - padding.right}
            y2={prevCloseY}
            stroke="#555"
            strokeWidth="1"
            strokeDasharray="3,3"
            vectorEffect="non-scaling-stroke"
            opacity="0.4"
          />
        )}

        {/* Filled area under line */}
        <path
          d={`${pathD} L ${points[points.length - 1].x},${height - padding.bottom} L ${padding.left},${height - padding.bottom} Z`}
          fill={`url(#${gradientId})`}
          className="transition-all duration-500"
        />

        {/* Main price line */}
        <path
          d={pathD}
          fill="none"
          stroke={color}
          strokeWidth="2"
          vectorEffect="non-scaling-stroke"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="transition-all duration-500"
        />

        {/* News markers — vertical guides only; the dots are HTML overlays below
            so they cannot be stretched by preserveAspectRatio="none". */}
        {newsMarkers.map((marker) => (
          <line
            key={marker.item.id}
            x1={marker.x}
            y1={marker.y}
            x2={marker.x}
            y2={height - padding.bottom}
            stroke="#fbbf24"
            strokeWidth="1"
            strokeDasharray="2,2"
            vectorEffect="non-scaling-stroke"
            opacity={activeMarker?.item.id === marker.item.id ? 0.9 : 0.5}
          />
        ))}

        {/* Hover vertical line only - dot moved outside SVG */}
        {hoverData && hoverX !== null && (
          <line
            x1={Math.max(padding.left, Math.min(width - padding.right, hoverX))}
            y1={padding.top}
            x2={Math.max(padding.left, Math.min(width - padding.right, hoverX))}
            y2={height - padding.bottom}
            stroke="#ffffff"
            strokeWidth="1"
            vectorEffect="non-scaling-stroke"
            opacity="0.5"
          />
        )}
      </svg>
      
      {/* News marker dots — HTML overlays (see NEWS_MARKER_* comment above).
          Fixed pixel size + a 16px transparent hit area, independent of the
          stretched SVG viewBox. */}
      {newsMarkers.map((marker) => {
        const isHot = hoveredMarkerId === marker.item.id || activeMarker?.item.id === marker.item.id;
        const dotPx = isHot ? NEWS_MARKER_HOVER_PX : NEWS_MARKER_IDLE_PX;
        return (
          <button
            key={marker.item.id}
            type="button"
            data-news-marker={marker.date}
            aria-label={`News marker: ${marker.item.title} (${formatDateShort(marker.date)})`}
            aria-pressed={activeMarker?.item.id === marker.item.id}
            title={marker.item.title}
            onClick={(e) => handleMarkerClick(marker, e)}
            onMouseEnter={() => setHoveredMarkerId(marker.item.id)}
            onMouseLeave={() => setHoveredMarkerId(null)}
            onFocus={() => setHoveredMarkerId(marker.item.id)}
            onBlur={() => setHoveredMarkerId(null)}
            className="absolute z-[5] flex items-center justify-center -translate-x-1/2 -translate-y-1/2 rounded-full bg-transparent p-0 border-0 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-ast-accent"
            style={{
              left: `${(marker.x / width) * 100}%`,
              top: `${(marker.y / height) * 100}%`,
              width: NEWS_MARKER_HIT_PX,
              height: NEWS_MARKER_HIT_PX,
            }}
          >
            <span
              aria-hidden="true"
              className="block rounded-full transition-all duration-150"
              style={{
                width: dotPx,
                height: dotPx,
                backgroundColor: "#fbbf24",
                boxShadow: `0 0 0 1px ${NEWS_MARKER_OUTLINE}`,
              }}
            />
          </button>
        );
      })}

      {/* Hover dot - HTML element to avoid SVG aspect ratio stretching */}
      {hoverData && hoverX !== null && (
        <div 
          className="absolute w-3 h-3 rounded-full pointer-events-none"
          style={{ 
            left: `${(Math.max(padding.left, Math.min(width - padding.right, hoverX)) / width) * 100}%`,
            top: `${(hoverData.y / height) * 100}%`,
            transform: 'translate(-50%, -50%)',
            backgroundColor: color,
            boxShadow: '0 0 0 2px var(--ast-text)',
          }}
        />
      )}

      {/* News marker tooltip */}
      {activeMarker && (
        <div 
          className="absolute z-10 bg-ast-surface border border-ast-border rounded-lg shadow-xl p-3 max-w-[200px]"
          style={{
            left: `${(activeMarker.x / width) * 100}%`,
            top: `${(activeMarker.y / height) * 100}%`,
            transform: "translate(-50%, -120%)",
          }}
        >
          <a 
            href={activeMarker.item.url} 
            data-story="company"
            target="_blank" 
            rel="noopener noreferrer"
            className="block text-xs text-ast-text hover:text-ast-accent line-clamp-3"
          >
            {activeMarker.item.title}
          </a>
          <div className="text-[10px] text-ast-muted mt-1">
            {formatDateShort(activeMarker.date)}
          </div>
        </div>
      )}
    </div>
  );
}

function getHoursAgo(dateStr: string | null): string {
  if (!dateStr) return "";
  const hours = Math.floor((Date.now() - new Date(dateStr).getTime()) / 3600000);
  if (hours < 1) return "just now";
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

/**
 * Focus trap for the company drawer (AST issue #96).
 *
 * `role="dialog"` + `aria-modal="true"` + Escape-to-close already tell assistive
 * tech this is a modal, but nothing stopped the browser's own Tab order from
 * walking out of the drawer into the page behind the overlay. These helpers keep
 * keyboard focus inside the dialog and hand it back to whatever opened it.
 *
 * Selector mirrors the HTML spec's focusable candidates. `:visible` checks are
 * deliberately avoided — jsdom has no layout, and the drawer only renders
 * interactive elements it actually shows.
 */
export const FOCUSABLE_SELECTOR =
  'a[href], area[href], button, input, select, textarea, iframe, object, embed, [tabindex], [contenteditable="true"]';

/** Elements inside `container` that can currently take keyboard focus. */
export function getFocusableElements(container: HTMLElement | null): HTMLElement[] {
  if (!container || typeof container.querySelectorAll !== "function") return [];
  const nodes = Array.from(
    container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
  ) as HTMLElement[];
  return nodes.filter((el) => {
    if (el.hasAttribute?.("disabled")) return false;
    // Prefer the attribute over the IDL property so the check works on stubs
    // and in jsdom alike.
    if (el.getAttribute?.("tabindex") === "-1") return false;
    if (el.getAttribute?.("aria-hidden") === "true") return false;
    return true;
  });
}

/**
 * Where Tab should land when the browser would otherwise leave the dialog.
 * Returns `null` when the default tab order is already correct (i.e. focus is
 * on a middle element and should simply advance).
 */
export function getTrapTarget(
  container: HTMLElement | null,
  active: HTMLElement | null,
  shift: boolean
): HTMLElement | null {
  const items = getFocusableElements(container);
  if (items.length === 0) return null;
  const first = items[0];
  const last = items[items.length - 1];

  if (!active || !items.includes(active)) {
    // Focus was lost (e.g. the focused node unmounted after a range click):
    // pull it back to the near edge instead of letting it fall to <body>.
    return shift ? last : first;
  }
  if (shift && active === first) return last;
  if (!shift && active === last) return first;
  return null;
}

/**
 * Wraps Tab / Shift+Tab inside the dialog. Returns true when the event was
 * consumed (caller should do nothing further). Mutates focus only through
 * `element.focus()`, so it works with a real DOM and with the stub elements
 * the tests drive it with.
 */
export function trapTabKey(
  event: Pick<KeyboardEvent, "key" | "shiftKey"> & { preventDefault: () => void },
  container: HTMLElement | null,
  active: HTMLElement | null
): boolean {
  if (event.key !== "Tab") return false;
  if (getFocusableElements(container).length === 0) {
    // Nothing to move to — keep focus where it is rather than escaping.
    event.preventDefault();
    return true;
  }
  const target = getTrapTarget(container, active, event.shiftKey);
  if (!target) return false;
  event.preventDefault();
  target.focus?.();
  return true;
}

/**
 * Returns focus to the element that opened the drawer when it closes. Skips
 * `<body>`/`<html>` (they are not meaningful restore targets) and nodes that
 * have since been detached.
 */
export function restoreFocusTo(opener: HTMLElement | null): void {
  if (!opener) return;
  if (typeof opener.focus !== "function") return;
  const doc = (opener as { ownerDocument?: Document | null }).ownerDocument;
  if (doc && (opener === doc.body || opener === doc.documentElement)) return;
  if (opener.isConnected === false) return;
  opener.focus();
}

interface DrawerContentProps {
  companyName: string;
  companyData: EntityData | null;
  onClose: () => void;
}

export function DrawerContent({ companyName, companyData, onClose }: DrawerContentProps) {
  // The current parent (controlling owner), from entity_ownership (033).
  const parent = controllingOwner(companyData);
  // Only on the company's own page: a subsidiary can carry its parent's ticker.
  const earningsTicker = parent ? null : companyData?.ticker;
  const [stockData, setStockData] = useState<StockResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [chartRange, setChartRange] = useState<ChartRange>(DEFAULT_CHART_RANGE);
  const [hoverPrice, setHoverPrice] = useState<number | null>(null);
  const [hoverDate, setHoverDate] = useState<string | null>(null);
  const [pendingRange, setPendingRange] = useState<ChartRange | null>(null);

  // Watch/unwatch state (spec §5.1). `isAuthed === null` means "unknown yet"
  // (before the session check resolves); the star stays disabled until known.
  const [isWatched, setIsWatched] = useState(false);
  const [isAuthed, setIsAuthed] = useState<boolean | null>(null);
  const [watchPending, setWatchPending] = useState(false);
  // Set when a toggle fails; the star must never revert silently (t_7a718c60).
  const [watchError, setWatchError] = useState<string | null>(null);

  // "Show in USD" preference for a non-USD quote. Default off; persisted across
  // drawer opens in localStorage. Read in an effect (not during render) so the
  // server-rendered markup and the first client render stay identical.
  const [showUsd, setShowUsd] = useState(false);

  useEffect(() => {
    try {
      setShowUsd(localStorage.getItem(SHOW_USD_STORAGE_KEY) === "1");
    } catch {
      /* localStorage unavailable (private mode) — keep the default off */
    }
  }, []);

  const handleToggleUsd = useCallback(() => {
    setShowUsd((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(SHOW_USD_STORAGE_KEY, next ? "1" : "0");
      } catch {
        /* persistence is best-effort; the toggle still works this session */
      }
      return next;
    });
  }, []);
  
  // Cache previous history to prevent flicker during range changes
  const prevHistoryRef = useRef<StockHistory[]>([]);
  if (stockData?.history && stockData.history.length > 0) {
    prevHistoryRef.current = stockData.history;
  }

  // Focus trap (AST #96). The opener is captured during the *first render*:
  // by the time effects run, `autoFocus` on the close button has already moved
  // focus, so reading `document.activeElement` in an effect would capture the
  // close button instead of the trigger that opened the drawer.
  const dialogRef = useRef<HTMLDivElement>(null);
  const openerRef = useRef<HTMLElement | null>(
    typeof document !== "undefined" ? (document.activeElement as HTMLElement | null) : null
  );

  useEffect(() => {
    function handleTrapKeyDown(e: KeyboardEvent) {
      trapTabKey(
        e,
        dialogRef.current,
        typeof document !== "undefined" ? (document.activeElement as HTMLElement | null) : null
      );
    }
    // Capture phase: wrap the Tab before anything else can act on it.
    window.addEventListener("keydown", handleTrapKeyDown, true);
    return () => {
      window.removeEventListener("keydown", handleTrapKeyDown, true);
      restoreFocusTo(openerRef.current);
    };
  }, []);

  const relatedItems = useMemo(() => {
    if (!companyData) return [];
    const matchTerms = [companyData.canonical_name.toLowerCase(), ...(companyData.entity_aliases || []).map((a) => a.alias.toLowerCase())];
    return globalItems
      .filter((item) => {
        const tags = (item.tags as Record<string, string[]>) || {};
        const companies = (tags.company || []).map((c) => c.toLowerCase());
        return companies.some((c) => matchTerms.some((term) => c.includes(term) || term.includes(c)));
      })
      .slice(0, 8);
  }, [companyData]);

  // Reset the range to the default when the drawer opens for a different
  // company (t_21b0b117). Keyed on the company identity — not the range — so a
  // manual selection survives a same-company data refresh but never leaks
  // across a company switch (e.g. hopping between entities via the tray).
  useEffect(() => {
    setChartRange(DEFAULT_CHART_RANGE);
    setPendingRange(null);
  }, [companyData?.id, companyName]);

  useEffect(() => {
    // Private (delisted / no-longer-traded) entities have no live quote to fetch.
    // Skip the Yahoo call entirely so a stale historical ticker left on the row
    // can never fire a failed quote request (AST t_64cba19d — EA went private).
    if (!companyData || !companyData.ticker || companyData.is_public === false) return;

    const fetchStock = async () => {
      setLoading(true);
      try {
        const config = RANGE_CONFIG[chartRange];
        const res = await fetch(`/api/stock/${companyData.ticker}?range=${config.range}`);
        const data = await res.json();
        setStockData(data);
      } catch {
        setStockData(null);
      } finally {
        setLoading(false);
        setPendingRange(null);
      }
    };

    fetchStock();
  }, [companyData, chartRange]);

  // Keyboard shortcuts for chart ranges
  useEffect(() => {
    const RANGE_KEYS: Record<string, ChartRange> = {
      "1": "1d",
      "2": "1w",
      "3": "1mo",
      "4": "3mo",
      "5": "ytd",
      "6": "1y",
      "7": "all",
    };

    function handleKeyDown(e: KeyboardEvent) {
      // Ignore if typing in input
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      
      const range = RANGE_KEYS[e.key];
      if (range && !loading) {
        e.preventDefault();
        handleRangeChange(range);
      }
      
      // Escape to close
      if (e.key === "Escape") {
        onClose();
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [loading, onClose]);

  // Watch state: check session + fetch watched ids once per drawer open (§5.1).
  useEffect(() => {
    const entityId = companyData?.id;
    if (!entityId) return;
    let active = true;
    (async () => {
      let authed = false;
      try {
        const supabase = createAuthBrowserClient();
        const { data: { session } } = await supabase.auth.getSession();
        authed = !!session;
      } catch {
        authed = false;
      }
      if (!active) return;
      setIsAuthed(authed);
      if (!authed) {
        setIsWatched(false);
        return;
      }
      const ids = await fetchWatchedEntityIds();
      if (active) setIsWatched(ids.has(entityId));
    })().catch(() => {
      if (active) { setIsAuthed(false); setIsWatched(false); }
    });
    return () => { active = false; };
  }, [companyData?.id]);

  // Optimistic toggle: flip the star immediately, revert *and explain* if the
  // request fails. 401 is distinguished from 404/500 so the user learns whether
  // to sign in or whether the entity/API is the problem.
  const handleToggleWatch = useCallback(async () => {
    const entityId = companyData?.id;
    if (!entityId || !isAuthed || watchPending) return;
    const next = !isWatched;
    setIsWatched(next);
    setWatchError(null);
    setWatchPending(true);
    const { ok, status } = await toggleWatchlistEntry(entityId, next);
    setWatchPending(false);
    if (!ok) {
      setIsWatched(!next);
      setWatchError(watchlistErrorMessage(status));
      // A 401 means the session lapsed while the drawer was open: drop back to
      // the "Sign in to watch" affordance rather than offering a dead button.
      if (status === 401) setIsAuthed(false);
    }
  }, [companyData?.id, isAuthed, isWatched, watchPending]);

  const handleRangeChange = (newRange: ChartRange) => {
    if (newRange === chartRange) return;
    setPendingRange(newRange);
    setChartRange(newRange);
  };

  const quote = stockData?.quote;
  const fx: FxRate | null = stockData?.fx ?? null;
  // Use cached history during loading to prevent flicker
  const history = stockData?.history?.length ? stockData.history : prevHistoryRef.current;
  const isPositive = (quote?.change ?? 0) >= 0;

  // ── Optional USD view (t_4ced94a8) ──
  // Only offered for a non-USD quote whose spot rate Yahoo resolved. `display`
  // picks the currency to render and the multiplier for every local figure, so
  // price, change, market cap, 52W range and the whole chart history move
  // together. Default off; the preference is persisted in localStorage.
  const display = resolveUsdDisplay(quote?.currency, showUsd, fx);
  const rate = display.rate;
  const canConvertToUsd =
    !!quote && quote.currency?.toUpperCase() !== "USD" && !!fx && fx.rate > 0;

  const displayPrice = (quote?.price ?? 0) * rate;
  const displayChange = (quote?.change ?? 0) * rate;
  const displayMarketCap = (quote?.marketCap ?? 0) * rate;
  const displayHigh = (quote?.fiftyTwoWeekHigh ?? 0) * rate;
  const displayLow = (quote?.fiftyTwoWeekLow ?? 0) * rate;
  const displayPreviousClose =
    quote?.previousClose != null ? quote.previousClose * rate : undefined;

  // Chart history in the display currency (spot-rate conversion for v1). The
  // hover tooltip is interpolated from this series, so it inherits the currency.
  const chartHistory: StockHistory[] = useMemo(
    () => history.map((h) => ({ date: h.date, close: h.close * rate })),
    [history, rate]
  );

  // Drop a lingering hover readout when the currency flips so a stale price is
  // never formatted with the new currency symbol.
  useEffect(() => {
    setHoverPrice(null);
    setHoverDate(null);
  }, [display.active]);

  return (
    <div className="fixed inset-0 z-[9999]">
      <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" onClick={onClose} />
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="drawer-title" className="absolute inset-y-0 right-0 w-full sm:w-[92vw] sm:max-w-6xl bg-ast-bg border-l border-ast-border flex flex-col shadow-2xl">
        {/* Header */}
        <div className="px-5 py-4 border-b border-ast-border flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 id="drawer-title" className="text-lg font-semibold text-ast-text">{companyData?.canonical_name || companyName}</h2>
            {companyData?.ticker && !parent && companyData.is_public && (
              <span className="text-ast-accent text-sm">{companyData.ticker} · {companyData.exchange}</span>
            )}
            {parent && companyData?.ticker && (
              <span className="text-ast-muted text-sm">via {parent.entity.canonical_name} · {companyData.ticker}</span>
            )}
            {companyData?.description && (
              <p className="text-xs text-ast-muted mt-1 line-clamp-2 max-w-prose" data-testid="drawer-description">
                {companyData.description}
                {companyData.segment && <span className="text-ast-muted/70"> · {companyData.segment}</span>}
              </p>
            )}
            {companyData && (
              <CompanyOwnership owners={companyData.owners} holdings={companyData.holdings} onOpen={openCompanyDrawer} />
            )}
            {watchError && (
              <p role="alert" className="text-xs text-red-400 mt-1">{watchError}</p>
            )}
          </div>
          <div className="flex items-center gap-2">
            {/* Watch/unwatch star (§5.1) — only for a known entity. */}
            {companyData?.id && (
              <button
                type="button"
                onClick={handleToggleWatch}
                disabled={isAuthed !== true || watchPending}
                aria-pressed={isWatched}
                aria-label={isAuthed !== true ? "Sign in to watch" : isWatched ? "Unwatch company" : "Watch company"}
                title={isAuthed !== true ? "Sign in to watch" : isWatched ? "Watching" : "Watch"}
                className={`flex items-center gap-1 h-8 px-3 rounded border text-sm transition-colors ${
                  isWatched
                    ? "border-ast-accent text-ast-accent"
                    : "border-ast-border text-ast-muted hover:text-ast-text"
                } ${isAuthed !== true ? "opacity-50 cursor-not-allowed" : ""}`}
              >
                <span aria-hidden="true">{isWatched ? "★" : "☆"}</span>
                <span className="hidden sm:inline">{isWatched ? "Watching" : "Watch"}</span>
              </button>
            )}
            <button onClick={onClose} autoFocus aria-label="Close drawer" className="w-8 h-8 rounded border border-ast-border text-ast-muted hover:text-ast-text flex items-center justify-center">✕</button>
          </div>
        </div>

        {/* Phones read top-down: price, then coverage, then the chart. Wider
            screens keep the chart above the coverage list. */}
        <div className="flex-1 overflow-y-auto relative flex flex-col">
          {!companyData || !companyData.ticker || companyData.is_public === false ? (
            <div className="p-5 space-y-3 order-1">
              {companyData?.segment && !companyData.description && (
                <div className="text-ast-muted text-xs uppercase tracking-wide">{companyData.segment}</div>
              )}
              {parent && (
                <div className="text-sm text-ast-text">
                  Subsidiary of{" "}
                  <button type="button" onClick={() => openCompanyDrawer(parent.entity.canonical_name)} className="text-ast-accent hover:underline">
                    {parent.entity.canonical_name}
                  </button>
                  . Stock data, if any, is on the parent&apos;s page.
                </div>
              )}
              {!companyData?.is_public && (
                <div className="text-sm text-ast-muted">Private company — no public market data</div>
              )}
              {companyData?.ir_url && (
                <a
                  href={companyData.ir_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-block text-xs text-ast-accent hover:underline"
                >
                  Company website ↗
                </a>
              )}
              {!companyData && (
                <div className="text-ast-muted text-sm">No data available for "{companyName}"</div>
              )}
            </div>
          ) : (
            <>
              {/* Price display - show during load too */}
              <div className="px-5 py-4 border-b border-ast-border order-1">
                {loading && !stockData ? (
                  <div className="animate-pulse">
                    <div className="h-8 w-32 bg-ast-surface rounded mb-2" />
                    <div className="h-4 w-24 bg-ast-surface rounded" />
                  </div>
                ) : quote && quote.price != null ? (
                  <>
                    {/* Show hover price or current price (display currency may be USD) */}
                    <div className="flex items-baseline gap-3">
                      <span className="text-3xl font-semibold text-ast-text">
                        {formatCurrency(hoverPrice ?? displayPrice, display.currency)}
                      </span>
                      {hoverPrice === null ? (
                        <span className={isPositive ? "text-ast-mint" : "text-ast-pink"}>
                          {isPositive ? "▲" : "▼"} {formatCurrency(Math.abs(displayChange), display.currency)} ({(quote.changePercent ?? 0).toFixed(2)}%)
                        </span>
                      ) : (
                        <span className="text-ast-muted text-sm">{hoverDate}</span>
                      )}
                    </div>
                    {/* Optional USD conversion for a non-USD quote (t_4ced94a8). */}
                    {quote.currency?.toUpperCase() !== "USD" && (
                      <div className="mt-2 flex items-center gap-2 text-[11px]">
                        <button
                          type="button"
                          role="switch"
                          aria-checked={showUsd}
                          aria-label="Show prices in USD"
                          disabled={!canConvertToUsd}
                          onClick={handleToggleUsd}
                          title={canConvertToUsd ? "Convert this quote to US dollars" : "FX rate unavailable"}
                          className={`inline-flex items-center gap-1.5 h-6 px-2 rounded-full border transition-colors ${
                            display.active
                              ? "border-ast-accent text-ast-accent"
                              : "border-ast-border text-ast-muted hover:text-ast-text"
                          } ${!canConvertToUsd ? "opacity-50 cursor-not-allowed" : ""}`}
                        >
                          <span
                            aria-hidden="true"
                            className={`w-2 h-2 rounded-full ${display.active ? "bg-ast-accent" : "bg-ast-border"}`}
                          />
                          {display.active ? "Showing USD" : "Show in USD"}
                        </button>
                        {!canConvertToUsd && (
                          <span className="text-ast-muted">FX rate unavailable</span>
                        )}
                      </div>
                    )}
                  </>
                ) : (
                  <div className="text-ast-muted text-sm">Unable to load price data</div>
                )}
              </div>

              {/* Stats row */}
              {quote && quote.price != null && (
                <div className="grid grid-cols-3 gap-4 px-5 py-3 border-b border-ast-border bg-ast-surface/30 order-2">
                  <div className="text-center">
                    <div className="text-sm font-medium text-ast-text">{formatMarketCap(displayMarketCap, display.currency)}</div>
                    <div className="text-[10px] text-ast-muted">Market Cap</div>
                  </div>
                  <div className="text-center">
                    <div className="text-sm font-medium text-ast-text">{formatCurrency(displayHigh, display.currency)}</div>
                    <div className="text-[10px] text-ast-muted">52W High</div>
                  </div>
                  <div className="text-center">
                    <div className="text-sm font-medium text-ast-text">{formatCurrency(displayLow, display.currency)}</div>
                    <div className="text-[10px] text-ast-muted">52W Low</div>
                  </div>
                </div>
              )}

              {/* Chart section */}
              <div className="px-5 py-4 border-b border-ast-border order-4 sm:order-3" data-testid="drawer-chart-section">
                {/* The chart fills this box, so it can't overflow and overlay
                    the range buttons below (that swallowed clicks). Shorter on
                    phones so the coverage list isn't pushed off the screen. */}
                <div className="h-44 sm:h-80" data-testid="drawer-chart-box">
                  <InteractiveChart 
                    history={chartHistory} 
                    isPositive={isPositive}
                    currency={display.currency}
                    previousClose={displayPreviousClose}
                    newsItems={relatedItems}
                    isLoading={loading || pendingRange !== null}
                    onHover={(price, date) => {
                      setHoverPrice(price);
                      setHoverDate(date);
                    }}
                  />
                </div>
                
                {/* Range selector - minimal text style */}
                <div className="flex justify-end gap-1 mt-3 text-xs">
                  {(Object.keys(RANGE_CONFIG) as ChartRange[]).map((r) => (
                    <button
                      key={r}
                      onClick={() => handleRangeChange(r)}
                      disabled={loading}
                      className={`px-2 py-1 rounded transition-colors ${
                        chartRange === r 
                          ? "text-ast-accent font-semibold" 
                          : "text-ast-muted hover:text-ast-text"
                      } ${loading ? "opacity-50 cursor-not-allowed" : ""}`}
                    >
                      {RANGE_CONFIG[r].label}
                    </button>
                  ))}
                </div>
                
                {/* Scroll hint */}
                {relatedItems.length > 0 && (
                  <div className="hidden sm:block text-[10px] text-ast-muted text-center mt-2">
                    ↓ Recent Coverage
                  </div>
                )}
              </div>

              {/* Links */}
              {companyData.ir_url && (
                <div className="px-5 py-3 border-b border-ast-border flex gap-2 order-5 sm:order-4">
                  <a href={companyData.ir_url} target="_blank" rel="noopener noreferrer" className="flex-1 px-3 py-2 bg-ast-surface border border-ast-border rounded text-xs text-ast-muted hover:text-ast-accent text-center transition-colors">
                    📊 Investor Relations
                  </a>
                  {companyData.sec_url && (
                    <a href={companyData.sec_url} target="_blank" rel="noopener noreferrer" className="flex-1 px-3 py-2 bg-ast-surface border border-ast-border rounded text-xs text-ast-muted hover:text-ast-accent text-center transition-colors">
                      📄 SEC Filings
                    </a>
                  )}
                </div>
              )}
            </>
          )}

          {earningsTicker && <CompanyEarningsChanges ticker={earningsTicker} />}

          {/* Coverage — always shown, outside both branches */}
          <div className="px-5 py-4 order-3 sm:order-5 border-b border-ast-border sm:border-b-0" data-testid="drawer-coverage">
            <div className="text-xs text-ast-accent uppercase font-semibold mb-3">
              Recent Coverage ({relatedItems.length})
              {relatedItems.length > 0 && companyData?.ticker && (
                <span className="text-ast-muted font-normal ml-2">· shown on chart</span>
              )}
            </div>
            {relatedItems.length === 0 ? (
              <p className="text-ast-muted text-xs">No recent coverage found.</p>
            ) : (
              <div className="space-y-3">
                {relatedItems.map((item) => (
                  <a key={item.id} href={item.url} data-story="company" target="_blank" rel="noopener noreferrer" className="block group">
                    <div className="flex items-start gap-2">
                      <span className="w-2 h-2 rounded-full bg-amber-400 mt-1.5 flex-shrink-0" />
                      <div>
                        <p className="text-xs text-ast-text group-hover:text-ast-accent line-clamp-2">{item.title}</p>
                        <div className="flex items-center gap-2 mt-1">
                          <span className="text-[10px] text-ast-muted">{item.sources?.name}</span>
                          <span className="text-[10px] text-ast-muted">{getHoursAgo(item.published_at)}</span>
                        </div>
                      </div>
                    </div>
                  </a>
                ))}
              </div>
            )}
          </div>
        </div>
        {/* Outside the scroller, so it stays at the bottom edge instead of
            scrolling up across the text. */}
        <div className="absolute bottom-0 left-0 right-0 h-12 bg-gradient-to-t from-ast-bg to-transparent pointer-events-none" />
      </div>
    </div>
  );
}

export function CompanyDrawerPortal() {
  const [selectedCompany, setSelectedCompany] = useState<string | null>(null);
  const [mounted, setMounted] = useState(false);
  const [companyData, setCompanyData] = useState<EntityData | null>(null);

  useEffect(() => {
    setMounted(true);
    globalOpenCompany = setSelectedCompany;
    return () => {
      globalOpenCompany = null;
    };
  }, []);

  // Deep link (weekly digest email → `/?company=<canonical name>`): open the
  // drawer for that entity once on load. Read once and ignore the param
  // afterwards, so closing the drawer does not immediately reopen it.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const name = parseCompanyDeepLink(window.location.search);
    if (name) setSelectedCompany(name);
  }, []);

  useEffect(() => {
    if (!selectedCompany) { setCompanyData(null); return; }
    track("company_opened", { company: selectedCompany });
    fetchEntityByAlias(selectedCompany).then(setCompanyData);
  }, [selectedCompany]);

  if (!mounted || !selectedCompany) return null;

  return createPortal(
    <DrawerContent
      companyName={selectedCompany}
      companyData={companyData}
      onClose={() => setSelectedCompany(null)}
    />,
    document.body
  );
}

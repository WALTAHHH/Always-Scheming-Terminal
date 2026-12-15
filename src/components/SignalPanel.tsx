"use client";

import { useMemo, useState, useEffect } from "react";
import type { FeedItem } from "@/lib/database.types";
import { clusterItems, type StoryCluster } from "@/lib/cluster";
import { scoreCluster, getClusterScoreBreakdown, type ScoreBreakdown } from "@/lib/importance";
import { CompanyTag } from "./CompanyTag";
import { SourceFavicon } from "./SourceFavicon";
import { TimeAgo } from "./TimeAgo";
import {
  DEFAULT_EXPANSION,
  getHiddenCount,
  readExpansion,
  sliceVisible,
  toggleSection,
  writeExpansion,
  type ExpansionState,
  type SectionId,
} from "@/lib/sectionExpansion";
import { getSignalChip, getSignalStripeClass } from "@/lib/chip-styles";

interface SignalPanelProps {
  items: FeedItem[];
  /**
   * Deep-link entry point: pre-select a filter chip. Allowlisted by the caller
   * (`LiveFeed` parses `?filter=` against the same union), so an arbitrary
   * query string can never reach this state.
   */
  initialFilter?: SourceFilter;
  /** Desktop only: hides the signals column (the feed takes the full width). */
  onHide?: () => void;
}

interface TopStory {
  id: string;
  title: string;
  sourceCount: number;
  articleCount: number;
  companies: string[];
  publishedAt: string | null;
  trending: "up" | "stable" | "new";
  importanceScore: number;
  breakdown: ScoreBreakdown;
  sourceNames: string[];
  leadUrl: string;
  relatedArticles: { title: string; source: string; url: string }[];
}

interface WorthReading {
  id: string;
  title: string;
  source: string;
  sourceUrl: string;
  sourceType: string;
  importanceScore: number;
  url: string;
}

interface DbSignal {
  id: string;
  signal_type: string;
  summary: string;
  investment_relevance_score: number;
  companies: string[];
  title: string;
  url: string;
  published_at: string | null;
  created_at: string | null;
}

function getHoursAgo(dateStr: string | null): number {
  if (!dateStr) return 999;
  const diff = Date.now() - new Date(dateStr).getTime();
  return Math.floor(diff / (1000 * 60 * 60));
}

// Chip label + class for a signal type come from the shared literal map so the
// Signals list and the Deals section render the same chip (see chip-styles.ts).
function getSignalBadge(signalType: string): { label: string; className: string } {
  return getSignalChip(signalType);
}

/** 0.73 → 73, the way the panel shows relevance. */
export function relevancePercent(score: number): number {
  return Math.round(Math.min(Math.max(score, 0), 1) * 100);
}

function getSignalBorderColor(signalType: string): string {
  return getSignalStripeClass(signalType);
}

function formatSignalType(signalType: string): string {
  return signalType
    .split('_')
    .map(word => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

function ScoreBreakdownPanel({ 
  breakdown, 
  leadUrl,
  relatedArticles 
}: { 
  breakdown: ScoreBreakdown; 
  leadUrl: string;
  relatedArticles: { title: string; source: string; url: string }[];
}) {
  return (
    <div className="mt-2 p-2 bg-ast-surface/80 rounded border border-ast-border/50 text-[10px]">
      {/* Why it ranked */}
      <div className="text-ast-muted mb-1.5 font-medium">Why this ranked</div>
      <div className="space-y-1 mb-3">
        {breakdown.factors.map((factor, i) => (
          <div key={i} className="flex items-center justify-between gap-2">
            <span className="text-ast-text">
              {factor.label}
              {factor.detail && <span className="text-ast-muted ml-1">({factor.detail})</span>}
            </span>
            <span className="text-ast-gold">+{(factor.value * 100).toFixed(0)}%</span>
          </div>
        ))}
      </div>
      
      {/* All articles in cluster */}
      <div className="pt-2 border-t border-ast-border/50">
        <div className="text-ast-muted mb-1.5 font-medium">
          {relatedArticles.length + 1} article{relatedArticles.length > 0 ? "s" : ""} in cluster
        </div>
        <div className="space-y-1.5">
          <a 
            href={leadUrl} 
            target="_blank" 
            rel="noopener noreferrer"
            className="block text-ast-accent hover:underline"
            onClick={(e) => e.stopPropagation()}
          >
            → Lead article ↗
          </a>
          {relatedArticles.map((article, i) => (
            <a
              key={i}
              href={article.url}
              target="_blank"
              rel="noopener noreferrer"
              className="block text-ast-text hover:text-ast-accent transition-colors"
              onClick={(e) => e.stopPropagation()}
            >
              → {article.source}: {article.title.slice(0, 60)}{article.title.length > 60 ? "..." : ""} ↗
            </a>
          ))}
        </div>
      </div>
    </div>
  );
}

export type SourceFilter = "all" | "deals" | "watchlist";

/** Signal types the Deals chip keeps. */
export const DEAL_SIGNAL_TYPES = new Set(["fundraising", "acquisition", "earnings"]);

const FILTER_CHIPS: { value: SourceFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "deals", label: "Deals" },
  { value: "watchlist", label: "★ Watchlist" },
];

/** Shape of the subset of GET /api/v1/watchlist this component needs. */
interface WatchlistApiEntry {
  entity?: { canonical_name?: string | null; ticker?: string | null } | null;
}

/**
 * Inline "Show N more" / "Show less" control for a capped section. Renders
 * nothing when the section fits inside the collapsed cap. `aria-expanded`
 * conveys the state and the button is a plain toggle, so expanding never
 * remounts the scroll container (the panel keeps its scroll position and the
 * content below simply grows).
 */
function SectionToggle({
  hidden,
  expanded,
  onToggle,
  accentClass,
}: {
  hidden: number;
  expanded: boolean;
  onToggle: () => void;
  accentClass: string;
}) {
  if (!expanded && hidden <= 0) return null;
  return (
    <button
      type="button"
      aria-expanded={expanded}
      onClick={onToggle}
      className={`text-[11px] font-medium px-2 py-1 rounded border border-transparent hover:border-ast-border transition-colors ${accentClass}`}
    >
      {expanded ? "Show less" : `Show ${hidden} more`}
    </button>
  );
}

export function SignalPanel({ items, initialFilter = "all", onHide }: SignalPanelProps) {
  const [expandedStory] = useState<string | null>(null); // kept for future use
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>(initialFilter);
  const [signals, setSignals] = useState<DbSignal[]>([]);
  // Lowercased canonical names + tickers of the companies the user watches.
  const [watchedNames, setWatchedNames] = useState<Set<string>>(new Set());
  // Per-section collapsed/expanded state for the capped signals/deals lists.
  // Starts collapsed so first render matches the server output; the persisted
  // choice is applied after mount to stay SSR/hydration safe.
  const [expansion, setExpansion] = useState<ExpansionState>(DEFAULT_EXPANSION);

  // Restore the remembered expansion state. Read after mount so the initial
  // render (and any server-rendered HTML) is deterministic.
  useEffect(() => {
    const storage = typeof window !== "undefined" ? window.sessionStorage : null;
    setExpansion(readExpansion(storage));
  }, []);

  const handleToggleSection = (section: SectionId) => {
    setExpansion((prev) => {
      const next = toggleSection(prev, section);
      const storage = typeof window !== "undefined" ? window.sessionStorage : null;
      writeExpansion(storage, next);
      return next;
    });
  };

  // Fetch DB signals
  useEffect(() => {
    fetch("/api/v1/signals")
      .then((r) => r.json())
      .then((data) => setSignals(data.signals || []))
      .catch(() => setSignals([]));
  }, []);

  // Fetch the user's watchlist so the "Watchlist" chip can match company names.
  // Degrades silently to an empty set for signed-out users / API failures.
  useEffect(() => {
    let cancelled = false;
    fetch("/api/v1/watchlist", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (cancelled) return;
        const names = new Set<string>();
        const entries: WatchlistApiEntry[] = Array.isArray(data?.data) ? data.data : [];
        for (const entry of entries) {
          const name = entry?.entity?.canonical_name;
          const ticker = entry?.entity?.ticker;
          if (name) names.add(name.toLowerCase());
          if (ticker) names.add(ticker.toLowerCase());
        }
        setWatchedNames(names);
      })
      .catch(() => {
        if (!cancelled) setWatchedNames(new Set());
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Signals after the active chip filter. "Watchlist" keeps only signals whose
  // companies array intersects the watched canonical names/tickers.
  const visibleSignals = useMemo(() => {
    if (sourceFilter === "deals") {
      return signals.filter((signal) => DEAL_SIGNAL_TYPES.has(signal.signal_type));
    }
    if (sourceFilter !== "watchlist") return signals;
    return signals.filter((signal) =>
      (signal.companies || []).some((company) =>
        watchedNames.has(company.toLowerCase())
      )
    );
  }, [signals, sourceFilter, watchedNames]);
  
  // Capped views: each section renders the top N (collapsed) or every item
  // (expanded). The signals fetch already returns up to the API's default
  // limit, so expanding never triggers another request.
  const shownSignals = useMemo(
    () => sliceVisible(visibleSignals, expansion.signals),
    [visibleSignals, expansion.signals]
  );
  const hiddenSignals = getHiddenCount(visibleSignals.length, expansion.signals);

  return (
    <div className="h-full flex flex-col bg-ast-bg">

      
      <div className="flex-1 overflow-y-auto flex flex-col">
        <div className="max-w-5xl mx-auto w-full">
          {/* DB Signals Section */}
          <div className="border-b border-ast-border">
            <div className="sticky top-0 px-4 py-2 bg-ast-bg/95 backdrop-blur-sm border-b border-ast-border/50 flex items-center gap-1.5 flex-wrap">
              <span className="text-ast-accent text-xs font-semibold tracking-wide mr-1">
                ⚡ SIGNALS · {visibleSignals.length}
              </span>
              {FILTER_CHIPS.map(({ value, label }) => {
                const active = sourceFilter === value;
                return (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setSourceFilter(value)}
                    aria-pressed={active}
                    className={`text-[10px] px-2 py-0.5 rounded-full border transition-colors ${
                      active
                        ? "bg-ast-accent/20 border-ast-accent/40 text-ast-accent"
                        : "border-ast-border text-ast-muted hover:text-ast-text hover:border-ast-accent/40"
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
              {onHide && (
                <button
                  type="button"
                  onClick={onHide}
                  title="Hide signals (feed only)"
                  aria-label="Hide signals"
                  className="ml-auto hidden sm:inline-flex items-center gap-1 text-[10px] text-ast-muted hover:text-ast-text px-2 py-0.5 rounded border border-transparent hover:border-ast-border transition-colors"
                >
                  Hide ⇥
                </button>
              )}
            </div>
            <div className="px-4 py-3 space-y-3">
              {visibleSignals.length === 0 ? (
                <p className="text-ast-muted text-xs">
                  {sourceFilter === "watchlist"
                    ? "No signals for the companies you watch yet. Watch more companies to widen the net."
                    : sourceFilter === "deals"
                      ? "No deals or earnings yet"
                      : "No signals extracted yet"}
                </p>
              ) : (
                shownSignals.map((signal) => {
                  const badge = getSignalBadge(signal.signal_type);
                  const scoreColor = signal.investment_relevance_score >= 0.8 
                    ? "text-ast-mint" 
                    : "text-ast-gold";
                  
                  return (
                    <div
                      key={signal.id}
                      onClick={() => window.open(signal.url, '_blank', 'noopener,noreferrer')}
                      className={`block group rounded hover:bg-ast-mint/5 cursor-pointer transition-colors -mx-2 px-2 border-l-2 ${getSignalBorderColor(signal.signal_type)}`}
                    >
                      <div className="flex items-start gap-2">
                        <span className={badge.className}>
                          {badge.label}
                        </span>
                        <div className="flex-1 min-w-0">
                          <p className="text-ast-text text-sm font-medium leading-snug line-clamp-3 sm:line-clamp-2 group-hover:text-ast-accent transition-colors">
                            {signal.summary}
                          </p>
                          <div className="flex items-center gap-2 mt-1 flex-wrap">
                            <div className="relative inline-flex group/tip">
                              <span
                                className={`${scoreColor} text-[10px] cursor-help`}
                                title="Relevance, 0 to 100: how strongly this looks like a market-moving event."
                                data-testid="signal-relevance"
                              >
                                Relevance {relevancePercent(signal.investment_relevance_score)}
                              </span>
                              <div className="absolute left-0 top-full mt-1 hidden group-hover/tip:block z-50">
                                <div className="px-3 py-2 rounded text-[10px] min-w-[210px] border border-ast-border bg-ast-surface shadow-lg text-ast-text">
                                  <div className="flex flex-col gap-1">
                                    <div className="flex items-baseline justify-between">
                                      <span className="text-ast-muted">Relevance</span>
                                      <span className={`text-sm font-bold ${scoreColor}`}>
                                        {relevancePercent(signal.investment_relevance_score)}
                                      </span>
                                    </div>
                                    <div className="flex items-baseline justify-between">
                                      <span className="text-ast-muted">Signal</span>
                                      <span className="text-ast-text font-medium">
                                        {formatSignalType(signal.signal_type)}
                                      </span>
                                    </div>
                                  </div>
                                  <div className="mt-1.5 pt-1.5 border-t border-ast-border/50 text-ast-muted leading-snug">
                                    Relevance, 0 to 100. Higher means stronger evidence of a market-moving event.
                                  </div>
                                </div>
                              </div>
                            </div>
                            {(signal.published_at || signal.created_at) && (
                              <TimeAgo
                                date={signal.published_at || signal.created_at}
                                relativeOnly
                                className="text-ast-muted text-[10px]"
                              />
                            )}
                            {signal.companies.length > 0 && (
                              <div className="flex gap-1">
                                {signal.companies.slice(0, 3).map((c) => (
                                  <CompanyTag key={c} name={c} />
                                ))}
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
              <SectionToggle
                hidden={hiddenSignals}
                expanded={expansion.signals}
                onToggle={() => handleToggleSection("signals")}
                accentClass="text-ast-accent"
              />


            </div>
          </div>
  
        </div>

      </div>

    </div>
  );
}
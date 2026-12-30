"use client";

import { useMemo, useState, useEffect } from "react";
import type { FeedItem } from "@/lib/database.types";
import { track } from "@/lib/analytics";
import { clusterItems, type StoryCluster } from "@/lib/cluster";
import { scoreCluster, getClusterScoreBreakdown, type ScoreBreakdown } from "@/lib/importance";
import { CompanyTag } from "./CompanyTag";
import { SourceFavicon } from "./SourceFavicon";
import { TimeAgo } from "./TimeAgo";
import {
  DEFAULT_EXPANSION,
  readExpansion,
  toggleSection,
  writeExpansion,
  type ExpansionState,
  type SectionId,
} from "@/lib/sectionExpansion";
import { getSignalChip, getSignalStripeClass } from "@/lib/chip-styles";
import { buildBrief, type BriefWindow, type Ranked } from "@/lib/signal-brief";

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
  /** Which screen edge the column folds toward when hidden (sets the arrow). */
  hideEdge?: "left" | "right";
  /** Desktop only: swaps which side the feed and signals sit on. */
  onSwapSides?: () => void;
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
  /** The extractor's one-sentence explanation of the score, if stored. */
  reasoning?: string | null;
  /** Signals on the same story, merged into this one. */
  report_count?: number | null;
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
            data-story="signals"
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
              data-story="signals"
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

/** Waits before the second and third try at loading signals. */
export const SIGNAL_RETRY_DELAYS_MS = [1_000, 3_000];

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

/** Plain-language explanation of the relevance score and the ranking. */
export function HowRanked() {
  return (
    <div
      id="signals-how-ranked"
      className="mb-3 rounded border border-ast-border bg-ast-surface/60 px-3 py-2.5 text-[11px] leading-relaxed text-ast-muted normal-case tracking-normal"
    >
      <p className="text-ast-text font-medium mb-1">How signals are ranked</p>
      <ul className="space-y-1 list-disc pl-4">
        <li>
          <span className="text-ast-text">Relevance (0 to 100)</span> comes from three AI ratings of the story:
          how much it could move a listed company&apos;s shares (counts most), how big the companies involved are,
          and whether it is confirmed or still a rumour. Roundups, podcasts and opinion pieces are capped low.
        </li>
        <li>
          <span className="text-ast-text">What becomes a signal:</span> stories with a relevance of 40 or more out of
          100. This is about importance, not age. Stories that score lower stay in the feed.
        </li>
        <li>
          <span className="text-ast-text">Freshness:</span> a story&apos;s weight halves every 36 hours, so today&apos;s
          news can outrank a bigger story from last week.
        </li>
        <li>
          <span className="text-ast-text">Coverage:</span> more outlets reporting the same story lift it a little.
        </li>
        <li>
          <span className="text-ast-text">Your watchlist:</span> stories about companies you watch get a small boost.
        </li>
      </ul>
    </div>
  );
}

export function SignalPanel({ items, initialFilter = "all", onHide, hideEdge = "right", onSwapSides }: SignalPanelProps) {
  const [expandedStory] = useState<string | null>(null); // kept for future use
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>(initialFilter);
  const [briefWindow, setBriefWindow] = useState<BriefWindow>("week");
  // Ranking uses the current time; set after mount so server and client
  // render the same (empty-until-fetched) markup.
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 5 * 60_000);
    return () => clearInterval(t);
  }, []);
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

  // Fetch DB signals. A dropped request is tried again before the panel says
  // it failed, and "none" is only said once the server has answered.
  const [load, setLoad] = useState<"loading" | "ready" | "failed">("loading");
  const [loadRound, setLoadRound] = useState(0);
  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const attempt = async (n: number) => {
      try {
        const res = await fetch("/api/v1/signals");
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        if (cancelled) return;
        setSignals(data.signals || []);
        setLoad("ready");
      } catch {
        if (cancelled) return;
        if (n < SIGNAL_RETRY_DELAYS_MS.length) timer = setTimeout(() => attempt(n + 1), SIGNAL_RETRY_DELAYS_MS[n]);
        else setLoad("failed");
      }
    };
    void attempt(0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [loadRound]);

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
  
  // Nothing is ranked until the clock is known (after mount).
  const brief = useMemo(
    () =>
      now === null
        ? { top: [], notable: [], rest: [], older: [] }
        : buildBrief(visibleSignals, { now, watched: watchedNames, window: briefWindow }),
    [visibleSignals, now, watchedNames, briefWindow]
  );
  const inWindow = brief.top.length + brief.notable.length + brief.rest.length;
  const [olderOpen, setOlderOpen] = useState(false);
  const [howOpen, setHowOpen] = useState(false);
  const restOpen = expansion.signals;

  const open = (url: string) => {
    track("story_opened", { from: "signals" });
    window.open(url, "_blank", "noopener,noreferrer");
  };
  const isWatchedName = (s: DbSignal) =>
    (s.companies || []).some((c) => watchedNames.has(c.toLowerCase()));

  const emptyText =
    sourceFilter === "watchlist"
      ? "No signals for the companies you watch yet. Watch more companies to widen the net."
      : sourceFilter === "deals"
        ? "No deals or earnings yet"
        : "No signals extracted yet";

  const meta = (r: Ranked<DbSignal>) => {
    const s = r.signal;
    const reports = s.report_count ?? 1;
    return (
      <div className="relative z-10 flex items-center gap-2 mt-2 flex-wrap text-[10px] text-ast-muted">
        {s.companies.slice(0, 3).map((c) => (
          <CompanyTag key={c} name={c} />
        ))}
        {r.watched && <span className="text-ast-gold" title="On your watchlist">★ watched</span>}
        {reports > 1 && <span>{reports} reports</span>}
        {(s.published_at || s.created_at) && (
          <TimeAgo date={s.published_at || s.created_at} relativeOnly className="text-ast-muted text-[10px]" />
        )}
        <span
          className="ml-auto"
          title="Relevance, 0 to 100: an AI estimate of how much this could move gaming stocks or the sector."
          data-testid="signal-relevance"
        >
          Relevance {relevancePercent(s.investment_relevance_score)}
        </span>
      </div>
    );
  };

  const row = (r: Ranked<DbSignal>, quiet: boolean) => {
    const s = r.signal;
    const badge = getSignalBadge(s.signal_type);
    return (
      <li key={s.id}>
        <button
          type="button"
          onClick={() => open(s.url)}
          className="w-full text-left flex items-baseline gap-2 py-2 border-b border-ast-border/50 group"
        >
          <span className={`${badge.className} w-[4.25rem] justify-center`}>{badge.label}</span>
          <span
            className={`flex-1 min-w-0 leading-snug group-hover:text-ast-accent transition-colors ${
              quiet ? "text-ast-muted text-xs" : "text-ast-text text-[13px]"
            }`}
          >
            {r.watched && <span className="text-ast-gold mr-1" title="On your watchlist">★</span>}
            {s.summary}
          </span>
          {(s.published_at || s.created_at) && (
            <TimeAgo
              date={s.published_at || s.created_at}
              relativeOnly
              className="text-ast-muted text-[10px] flex-shrink-0"
            />
          )}
        </button>
      </li>
    );
  };

  return (
    <div className="h-full flex flex-col bg-ast-bg">
      <div className="flex-1 overflow-y-auto flex flex-col">
        <div className="max-w-5xl mx-auto w-full">
          <div className="sticky top-0 z-10 px-4 py-2 bg-ast-bg/95 backdrop-blur-sm border-b border-ast-border/50 flex items-center gap-1.5 flex-wrap">
            <span className="text-ast-accent text-xs font-semibold tracking-wide mr-1">
              ⚡ SIGNALS{load === "ready" ? ` · ${inWindow}` : ""}
            </span>
            <div className="inline-flex border border-ast-border rounded overflow-hidden mr-1" role="group" aria-label="Time window">
              {(
                [
                  { value: "today", label: "Today" },
                  { value: "week", label: "This week" },
                ] as const
              ).map(({ value, label }) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setBriefWindow(value)}
                  aria-pressed={briefWindow === value}
                  className={`text-[10px] px-2 py-0.5 transition-colors ${
                    briefWindow === value
                      ? "bg-ast-accent/15 text-ast-accent"
                      : "text-ast-muted hover:text-ast-text"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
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
            {(onSwapSides || onHide) && (
              <span className="ml-auto hidden sm:inline-flex items-center gap-1">
                {onSwapSides && (
                  <button
                    type="button"
                    onClick={onSwapSides}
                    title={hideEdge === "right" ? "Move signals to the left" : "Move signals to the right"}
                    aria-label="Swap sides with the feed"
                    className="inline-flex items-center gap-1 text-[10px] text-ast-muted hover:text-ast-text px-2 py-0.5 rounded border border-transparent hover:border-ast-border transition-colors"
                  >
                    ⇄ Swap
                  </button>
                )}
                {onHide && (
                  <button
                    type="button"
                    onClick={onHide}
                    title="Hide signals (feed only)"
                    aria-label="Hide signals"
                    className="inline-flex items-center gap-1 text-[10px] text-ast-muted hover:text-ast-text px-2 py-0.5 rounded border border-transparent hover:border-ast-border transition-colors"
                  >
                    {hideEdge === "right" ? "Hide ⇥" : "⇤ Hide"}
                  </button>
                )}
              </span>
            )}
          </div>

          <div className="px-4 pb-4">
            {load === "loading" ? (
              <div role="status" aria-label="Loading signals" className="space-y-2.5 py-3 animate-pulse">
                {[0, 1, 2].map((i) => (
                  <div key={i} className="space-y-2 rounded border border-ast-border px-3 py-3">
                    <div className="h-3 w-1/4 rounded bg-ast-border" />
                    <div className="h-4 w-5/6 rounded bg-ast-border" />
                    <div className="h-3 w-2/3 rounded bg-ast-border/60" />
                  </div>
                ))}
              </div>
            ) : load === "failed" ? (
              <p className="text-ast-muted text-xs py-3">
                Couldn&apos;t load signals.{" "}
                <button
                  type="button"
                  className="text-ast-accent hover:underline"
                  onClick={() => {
                    setLoad("loading");
                    setLoadRound((r) => r + 1);
                  }}
                >
                  Try again
                </button>
              </p>
            ) : visibleSignals.length === 0 ? (
              <p className="text-ast-muted text-xs py-3">{emptyText}</p>
            ) : now !== null && inWindow === 0 ? (
              briefWindow === "today" ? (
                <p className="text-ast-muted text-xs py-3">
                  Nothing in the last 24 hours.{" "}
                  <button type="button" className="text-ast-accent hover:underline" onClick={() => setBriefWindow("week")}>
                    Show this week
                  </button>
                </p>
              ) : (
                <p className="text-ast-muted text-xs py-3">Nothing this week.</p>
              )
            ) : (
              <>
                <div className="flex justify-between items-center text-[10px] uppercase tracking-wider text-ast-muted mt-3 mb-2">
                  <span>Top {brief.top.length} · {briefWindow === "today" ? "today" : "this week"}</span>
                  <button
                    type="button"
                    aria-expanded={howOpen}
                    aria-controls={howOpen ? "signals-how-ranked" : undefined}
                    onClick={() => setHowOpen((v) => !v)}
                    title="How signals are ranked"
                    className="uppercase tracking-wider hover:text-ast-text inline-flex items-center gap-1 py-1.5 -my-1.5"
                  >
                    ranked by impact <span aria-hidden="true" className="normal-case">ⓘ</span>
                  </button>
                </div>
                {howOpen && <HowRanked />}
                <ol className="space-y-2.5">
                  {brief.top.map((r, i) => {
                    const s = r.signal;
                    const badge = getSignalBadge(s.signal_type);
                    return (
                      <li key={s.id}>
                        <article
                          className={`group relative isolate rounded border border-ast-border border-l-2 ${getSignalBorderColor(s.signal_type)} bg-ast-surface/40 hover:bg-ast-surface/70 transition-colors px-3 py-2.5`}
                        >
                          <div className="flex items-center gap-2">
                            <span className="inline-flex items-center justify-center w-[18px] h-[18px] rounded-sm bg-ast-border text-ast-text text-[10px] font-semibold">
                              {i + 1}
                            </span>
                            <span className={badge.className}>{badge.label}</span>
                            <span className="text-[10px] text-ast-muted">{formatSignalType(s.signal_type)}</span>
                          </div>
                          <h3 className="mt-1.5 text-[15px] font-semibold text-ast-text leading-snug group-hover:text-ast-accent transition-colors">
                            {/* Stretched link: the whole card opens the story, and
                                company tags stay separate buttons above it. */}
                            <a
                              href={s.url}
                              data-story="signals"
                              target="_blank"
                              rel="noopener noreferrer"
                              className="after:absolute after:inset-0 after:content-[''] focus:outline-none focus-visible:underline"
                            >
                              {s.summary}
                            </a>
                          </h3>
                          {s.reasoning && (
                            <p className="mt-1 text-xs text-ast-muted leading-relaxed line-clamp-2">{s.reasoning}</p>
                          )}
                          {meta(r)}
                        </article>
                      </li>
                    );
                  })}
                </ol>

                {brief.notable.length > 0 && (
                  <>
                    <div className="flex justify-between text-[10px] uppercase tracking-wider text-ast-muted mt-4 mb-1">
                      <span>Also notable</span>
                      <span>{brief.notable.length}</span>
                    </div>
                    <ul>{brief.notable.map((r) => row(r, false))}</ul>
                  </>
                )}

                {brief.rest.length > 0 && (
                  <div className="mt-2">
                    <button
                      type="button"
                      aria-expanded={restOpen}
                      onClick={() => handleToggleSection("signals")}
                      className="text-[11px] font-medium text-ast-accent py-1.5 hover:underline"
                    >
                      {restOpen ? "Hide the rest ▴" : `Everything else (${brief.rest.length}) ▾`}
                    </button>
                    {restOpen && <ul>{brief.rest.map((r) => row(r, true))}</ul>}
                  </div>
                )}
              </>
            )}
            {brief.older.length > 0 && (
              <div className="mt-2">
                <button
                  type="button"
                  aria-expanded={olderOpen}
                  onClick={() => setOlderOpen((v) => !v)}
                  className="text-[11px] font-medium text-ast-muted py-1.5 hover:text-ast-text"
                >
                  {olderOpen
                    ? "Hide older ▴"
                    : `Older than ${briefWindow === "today" ? "today" : "this week"} (${brief.older.length}) ▾`}
                </button>
                {olderOpen && (
                  <ul>
                    {brief.older.map((signal) =>
                      row({ signal, rank: 0, watched: isWatchedName(signal) }, true)
                    )}
                  </ul>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

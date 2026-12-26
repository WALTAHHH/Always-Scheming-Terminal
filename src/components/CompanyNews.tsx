"use client";

/**
 * Signals and recent coverage for one company, after the chart in the company drawer.
 * They are two parts so the drawer can put the signals beside the chart and run
 * the headlines across the full width below (decision 056).
 * The chart marks the same stories, so the drawer owns the data (useCompanyNews).
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { TimeAgo } from "@/components/TimeAgo";
import { getSignalChip, getSignalStripeClass } from "@/lib/chip-styles";
import type { CompanyNews as News, CompanySignal, CompanyStory } from "@/lib/company-news";

const STORIES_SHOWN = 5;
/** In two columns, so the last row is full. Phones still show five. */
const STORIES_SHOWN_WIDE = 6;

export type NewsState = News & { status: "loading" | "ready" | "failed" | "signed-out" };

const EMPTY: News = { signals: [], stories: [] };

export function useCompanyNews(entityId: string | undefined): NewsState & { retry: () => void } {
  const [state, setState] = useState<NewsState>({ ...EMPTY, status: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    setState({ ...EMPTY, status: "loading" });
    if (!entityId) return;
    let current = true;
    const finish = (next: NewsState) => {
      if (current) setState(next);
    };
    fetch(`/api/company-news?entity_id=${encodeURIComponent(entityId)}`)
      .then(async (res) => {
        if (res.status === 401) return finish({ ...EMPTY, status: "signed-out" });
        if (!res.ok) throw new Error(String(res.status));
        const news = (await res.json()) as News;
        finish({ signals: news.signals ?? [], stories: news.stories ?? [], status: "ready" });
      })
      .catch(() => finish({ ...EMPTY, status: "failed" }));
    return () => {
      current = false;
    };
  }, [entityId, attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { ...state, retry };
}

const HEADING = "text-xs text-ast-accent uppercase font-semibold";

function Meta({ reports, date, source }: { reports: number; date: string | null; source?: string | null }) {
  return (
    <span className="text-[11px] text-ast-muted">
      {source && <>{source} · </>}
      {reports > 1 && <>{reports} reports · </>}
      <TimeAgo date={date} relativeOnly />
    </span>
  );
}

function SignalCard({ signal }: { signal: CompanySignal }) {
  const chip = getSignalChip(signal.signal_type);
  return (
    <li>
      <a
        href={signal.url}
        data-story="company"
        target="_blank"
        rel="noopener noreferrer"
        className={`group block h-full rounded border border-ast-border border-l-2 ${getSignalStripeClass(signal.signal_type)} bg-ast-surface/40 px-3 py-2.5 transition-colors hover:bg-ast-surface/70`}
      >
        <span className="flex items-center gap-2">
          <span className={chip.className}>{chip.label}</span>
          <Meta reports={signal.report_count} date={signal.published_at} />
        </span>
        <span className="mt-1.5 block text-sm font-semibold leading-snug text-ast-text group-hover:text-ast-accent">
          {signal.summary}
        </span>
        {signal.reasoning && (
          <span className="mt-1 line-clamp-2 text-xs leading-relaxed text-ast-muted">{signal.reasoning}</span>
        )}
      </a>
    </li>
  );
}

function StoryRow({ story, className }: { story: CompanyStory; className?: string }) {
  return (
    <li className={className}>
      <a href={story.url} data-story="company" target="_blank" rel="noopener noreferrer" className="group block py-1.5">
        <span className="line-clamp-2 text-[13px] leading-snug text-ast-text group-hover:text-ast-accent">{story.title}</span>
        <span className="block leading-tight">
          <Meta reports={story.reports} date={story.published_at} source={story.source} />
        </span>
      </a>
    </li>
  );
}

/** Stacked beside the chart; side by side on wide screens when there is no chart. */
export function CompanySignals({ signals, stacked }: { signals: CompanySignal[]; stacked: boolean }) {
  if (signals.length === 0) return null;
  const columns = signals.length > 2 ? "lg:grid-cols-3" : signals.length > 1 ? "lg:grid-cols-2" : "";
  return (
    <section data-testid="drawer-signals">
      <h3 className={`${HEADING} mb-2`}>Signals</h3>
      <ul className={stacked ? "space-y-2" : `grid gap-2 ${columns}`}>
        {signals.map((s) => (
          <SignalCard key={s.id} signal={s} />
        ))}
      </ul>
    </section>
  );
}

/** `wide`: two columns of headlines on wide screens, read left to right. */
export function CompanyCoverage({ news, onRetry, wide }: { news: NewsState; onRetry: () => void; wide: boolean }) {
  const [all, setAll] = useState(false);
  const { signals, stories, status } = news;
  const coverage = useRef<HTMLElement>(null);
  // The button pressed goes away, so focus moves to what it brought: the link
  // at this position.
  const refocus = useRef<number | null>(null);
  useEffect(() => {
    if (refocus.current === null || status === "loading") return;
    const at = refocus.current;
    refocus.current = null;
    // The reader may have moved on while a retry loaded.
    if (document.activeElement && document.activeElement !== document.body) return;
    coverage.current?.querySelectorAll<HTMLElement>("a, button")[at]?.focus();
  }, [status, all]);
  const shownWide = wide ? STORIES_SHOWN_WIDE : STORIES_SHOWN;
  const shown = all ? stories : stories.slice(0, shownWide);
  const moreOnPhone = stories.length - STORIES_SHOWN;
  const moreOnWide = stories.length - shownWide;

  const showAll = () => {
    const onWideScreen = wide && !!window.matchMedia?.("(min-width: 1024px)").matches;
    refocus.current = onWideScreen ? STORIES_SHOWN_WIDE : STORIES_SHOWN;
    setAll(true);
  };

  return (
    <section ref={coverage} data-testid="drawer-coverage">
      <h3 className={`${HEADING} mb-1`}>Recent coverage</h3>
      {status === "loading" && (
        <div className="animate-pulse space-y-3 py-2" role="status" aria-label="Loading coverage">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-8 rounded bg-ast-surface" />
          ))}
        </div>
      )}
      {status === "signed-out" && <p className="py-2 text-xs text-ast-muted">Sign in to see this company&apos;s coverage.</p>}
      {status === "failed" && (
        <p className="py-2 text-xs text-ast-muted">
          Coverage didn&apos;t load.{" "}
          <button type="button" onClick={() => { refocus.current = 0; onRetry(); }} className="text-ast-accent hover:underline">
            Try again
          </button>
        </p>
      )}
      {status === "ready" && stories.length === 0 && (
        <p className="py-2 text-xs text-ast-muted">
          {signals.length > 0 ? "No other stories about this company." : "No stories about this company yet."}
        </p>
      )}
      <ul className={wide ? "lg:grid lg:grid-cols-2 lg:gap-x-10" : ""}>
        {shown.map((s, i) => (
          <StoryRow key={s.id} story={s} className={!all && i >= STORIES_SHOWN ? "hidden lg:block" : undefined} />
        ))}
      </ul>
      {!all && moreOnPhone > 0 && (
        <button
          type="button"
          onClick={showAll}
          className={`min-h-11 text-xs text-ast-accent hover:underline sm:min-h-8 ${moreOnWide > 0 ? "" : "lg:hidden"}`}
        >
          {moreOnWide === moreOnPhone ? (
            `Show ${moreOnPhone} more`
          ) : (
            <>
              <span className="lg:hidden">Show {moreOnPhone} more</span>
              {moreOnWide > 0 && <span className="hidden lg:inline">Show {moreOnWide} more</span>}
            </>
          )}
        </button>
      )}
    </section>
  );
}

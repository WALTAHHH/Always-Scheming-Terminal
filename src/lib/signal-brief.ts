/**
 * Ranking for the Signals briefing.
 *
 * The briefing orders signals by impact instead of time, then splits them into
 * three tiers: a Top 3 shown as cards, up to 5 "Also notable" one-liners, and
 * everything else collapsed. Pure, so the order is unit-testable.
 *
 * rank = relevance × freshness + coverage + watchlist
 *   relevance  the AI's 0–1 investment_relevance_score
 *   freshness  halves every FRESHNESS_HALF_LIFE_HOURS (about a day and a half)
 *   coverage   +0.05 per extra report on the same story, at most +0.15
 *   watchlist  +0.10 when a company on the signal is watched
 */

export const FRESHNESS_HALF_LIFE_HOURS = 36;
export const COVERAGE_STEP = 0.05;
export const COVERAGE_MAX = 0.15;
export const WATCHLIST_BOOST = 0.1;
export const TOP_COUNT = 3;
export const NOTABLE_COUNT = 5;

export type BriefWindow = "today" | "week";
export const WINDOW_HOURS: Record<BriefWindow, number> = { today: 24, week: 24 * 7 };

export interface BriefSignal {
  id: string;
  investment_relevance_score: number;
  companies: string[];
  published_at: string | null;
  created_at: string | null;
  /** Number of signals on the same story (1 when it stands alone). */
  report_count?: number | null;
}

export interface Ranked<T> {
  signal: T;
  rank: number;
  watched: boolean;
}

export interface Brief<T> {
  top: Ranked<T>[];
  notable: Ranked<T>[];
  rest: Ranked<T>[];
  /** Signals outside the window, newest first, so nothing becomes unreachable. */
  older: T[];
}

function eventTime(s: BriefSignal): number | null {
  const v = s.published_at || s.created_at;
  if (!v) return null;
  const t = new Date(v).getTime();
  return Number.isNaN(t) ? null : t;
}

/** Hours since the event, never negative. Null when the signal has no date. */
export function ageHours(s: BriefSignal, now: number): number | null {
  const t = eventTime(s);
  return t === null ? null : Math.max(0, (now - t) / 3_600_000);
}

export function isWatched(s: BriefSignal, watched: Set<string>): boolean {
  return (s.companies || []).some((c) => watched.has(c.toLowerCase()));
}

export function rankSignal(s: BriefSignal, now: number, watched: Set<string>): number {
  const relevance = Math.min(Math.max(s.investment_relevance_score || 0, 0), 1);
  const age = ageHours(s, now);
  // Undated signals count as a week old rather than brand new.
  const freshness = Math.pow(0.5, (age ?? WINDOW_HOURS.week) / FRESHNESS_HALF_LIFE_HOURS);
  const extraReports = Math.max(0, (s.report_count ?? 1) - 1);
  const coverage = Math.min(extraReports * COVERAGE_STEP, COVERAGE_MAX);
  const watch = isWatched(s, watched) ? WATCHLIST_BOOST : 0;
  return relevance * freshness + coverage + watch;
}

/**
 * Keep signals inside the window (undated ones only in the week view), rank
 * them, and split into tiers.
 */
export function buildBrief<T extends BriefSignal>(
  signals: T[],
  { now, watched, window }: { now: number; watched: Set<string>; window: BriefWindow }
): Brief<T> {
  const maxAge = WINDOW_HOURS[window];
  const inWindow = (s: T) => {
    const age = ageHours(s, now);
    return age === null ? window === "week" : age <= maxAge;
  };
  const older = signals
    .filter((s) => !inWindow(s))
    .sort((a, b) => (eventTime(b) ?? 0) - (eventTime(a) ?? 0));
  const ranked = signals
    .filter(inWindow)
    .map((signal) => ({
      signal,
      rank: rankSignal(signal, now, watched),
      watched: isWatched(signal, watched),
    }))
    .sort(
      (a, b) =>
        b.rank - a.rank ||
        b.signal.investment_relevance_score - a.signal.investment_relevance_score ||
        a.signal.id.localeCompare(b.signal.id)
    );
  return {
    top: ranked.slice(0, TOP_COUNT),
    notable: ranked.slice(TOP_COUNT, TOP_COUNT + NOTABLE_COUNT),
    rest: ranked.slice(TOP_COUNT + NOTABLE_COUNT),
    older,
  };
}

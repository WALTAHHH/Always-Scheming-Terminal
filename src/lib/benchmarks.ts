import type { HistoryPoint } from "./companies-list";

/** Market benchmarks shown above the company list. Any Yahoo symbol works with /api/stock. */
export interface Benchmark {
  symbol: string;
  label: string;
  /** Longer label for wide layouts. */
  detail?: string;
  color: string;
}

export const BENCHMARKS: Benchmark[] = [
  { symbol: "^GSPC", label: "S&P 500", color: "#9ca3af" },
  { symbol: "^NDX", label: "Nasdaq 100", color: "#c4b5fd" },
  { symbol: "ESPO", label: "ESPO", detail: "video gaming ETF", color: "#f5c542" },
  { symbol: "HERO", label: "HERO", detail: "video games ETF", color: "#ff9f6b" },
];

export const MY_LIST_SERIES = "mine";
export const MY_LIST_COLOR = "#5bc0eb";

/** Lines drawn before the reader picks any. */
export const DEFAULT_SERIES = [MY_LIST_SERIES, "ESPO", "^GSPC"];

export const SAMPLE_POINTS = 48;

function cleanCloses(history: HistoryPoint[] | null | undefined): number[] {
  return (history ?? []).map((p) => p.close).filter((c) => Number.isFinite(c) && c > 0);
}

/**
 * A price history rescaled so its first close is 100, then sampled at `points`
 * evenly spaced positions. Sampling by position, not by date, lets series from
 * different exchanges (with different trading days or hours) share one chart.
 * Returns null with fewer than two usable closes.
 */
export function normalizedSeries(
  history: HistoryPoint[] | null | undefined,
  points = SAMPLE_POINTS
): number[] | null {
  const closes = cleanCloses(history);
  if (closes.length < 2) return null;
  const base = closes[0];
  const out: number[] = [];
  for (let i = 0; i < points; i++) {
    const pos = (i / (points - 1)) * (closes.length - 1);
    const lo = Math.floor(pos);
    const hi = Math.min(lo + 1, closes.length - 1);
    const value = closes[lo] + (closes[hi] - closes[lo]) * (pos - lo);
    out.push((value / base) * 100);
  }
  return out;
}

/**
 * The change a rebased series shows, so a card always matches its line. On 1D
 * this is from the first bar of the window, not from the previous close.
 */
export function seriesChange(series: number[] | null): number | null {
  return series && series.length > 0 ? series[series.length - 1] - 100 : null;
}

/** Equal-weight basket: the average of the members' normalized series. Null when none has data. */
export function equalWeightSeries(
  histories: (HistoryPoint[] | null | undefined)[],
  points = SAMPLE_POINTS
): number[] | null {
  const series = histories
    .map((h) => normalizedSeries(h, points))
    .filter((s): s is number[] => s !== null);
  if (series.length === 0) return null;
  return Array.from({ length: points }, (_, i) => series.reduce((sum, s) => sum + s[i], 0) / series.length);
}

/** Average of the known changes, or null when none is known. */
export function equalWeightChange(changes: (number | null)[]): number | null {
  const known = changes.filter((c): c is number => c !== null && Number.isFinite(c));
  if (known.length === 0) return null;
  return known.reduce((a, b) => a + b, 0) / known.length;
}

/** SVG polyline points for series on a shared scale, in a 100×100 box. */
export function chartPaths(series: number[][]): { points: string[]; baselineY: number | null } {
  const all = series.flat();
  if (all.length === 0) return { points: [], baselineY: null };
  const min = Math.min(...all, 100);
  const max = Math.max(...all, 100);
  const span = max - min || 1;
  const y = (v: number) => 95 - ((v - min) / span) * 90;
  return {
    points: series.map((s) =>
      s.map((v, i) => `${((i / Math.max(s.length - 1, 1)) * 100).toFixed(2)},${y(v).toFixed(2)}`).join(" ")
    ),
    baselineY: y(100),
  };
}

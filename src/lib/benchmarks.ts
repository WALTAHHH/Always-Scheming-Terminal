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
  { symbol: "METV", label: "METV", detail: "metaverse ETF", color: "#e879f9" },
  { symbol: "GAMR", label: "GAMR", detail: "video game leaders ETF", color: "#2dd4bf" },
  { symbol: "NERD", label: "NERD", detail: "Roundhill video games ETF", color: "#a3e635" },
];

export const MY_LIST_SERIES = "mine";
export const MY_LIST_COLOR = "#5bc0eb";

/**
 * Line colours for companies the reader adds to the chart, handed out in this
 * order. Four, because that is as many as stay clearly apart from each other on
 * the light and dark backgrounds, colour-blind readers included.
 */
export const COMPANY_COLORS = ["#8b5cf6", "#dc2626", "#15803d", "#d946a6"];

export interface ChartedCompany {
  id: string;
  color: string;
}

/**
 * Adds a company to the chart, or takes it off. A new one gets the first free
 * colour, so the lines already drawn keep theirs; with none free, nothing changes.
 */
export function toggleCharted(charted: ChartedCompany[], id: string): ChartedCompany[] {
  if (charted.some((c) => c.id === id)) return charted.filter((c) => c.id !== id);
  const color = COMPANY_COLORS.find((c) => !charted.some((x) => x.color === c));
  return color ? [...charted, { id, color }] : charted;
}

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
  points = SAMPLE_POINTS,
  /** Price that maps to 100; defaults to the first close. 1D passes the previous close. */
  baseline?: number | null
): number[] | null {
  const closes = cleanCloses(history);
  if (closes.length < 2) return null;
  const base = baseline && Number.isFinite(baseline) && baseline > 0 ? baseline : closes[0];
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

/** The change a rebased series shows at its end, so a card matches its line. */
export function seriesChange(series: number[] | null): number | null {
  return series && series.length > 0 ? series[series.length - 1] - 100 : null;
}

/** Equal-weight basket: the average of the members' normalized series. Null when none has data. */
export function equalWeightSeries(
  histories: (HistoryPoint[] | null | undefined)[],
  points = SAMPLE_POINTS,
  baselines: (number | null | undefined)[] = []
): number[] | null {
  const series = histories
    .map((h, i) => normalizedSeries(h, points, baselines[i]))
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

/** The previous close implied by a quote, for rebasing a 1D line; null without a quote. */
export function previousClose(quote: { price: number; changePercent: number } | null | undefined): number | null {
  if (!quote || !Number.isFinite(quote.price) || !Number.isFinite(quote.changePercent)) return null;
  const prev = quote.price / (1 + quote.changePercent / 100);
  return Number.isFinite(prev) && prev > 0 ? prev : null;
}

/** The gaming ETF the company drawer sets a share price against. */
export const GAME_STOCKS_FUND = "ESPO";

const DAY_MS = 86_400_000;
/** How far apart two "same" days may be: weekends and holidays, or the monthly points of ALL. */
const sameDayWithin = (range: string) => (range === "all" ? 16 : 4) * DAY_MS;

interface Prices {
  quote?: { changePercent: number; currency: string } | null;
  history: HistoryPoint[];
}

/**
 * How a fund moved over the days a company's own chart covers, in percent. The
 * ends come from the company's history, so a company listed two years ago is not
 * set against five years of the fund. Null when the fund has no price near
 * either end. A day's change is compared only for US dollar listings: other
 * exchanges' sessions are at other hours. The stock route sends 0 for a day's
 * change it does not know, so 0 counts as unknown.
 */
export function fundChangeOver(range: string, company: Prices, fund: Prices): number | null {
  if (range === "1d") return company.quote?.currency === "USD" ? fund.quote?.changePercent || null : null;
  const usable = (h: HistoryPoint[]) => h.filter((p) => Number.isFinite(p.close) && p.close > 0);
  const own = usable(company.history);
  const points = usable(fund.history);
  if (own.length < 2 || points.length < 2) return null;
  const away = (p: HistoryPoint, day: string) => Math.abs(Date.parse(p.date) - Date.parse(day));
  const first = own[0].date;
  const last = own[own.length - 1].date;
  // An hourly chart has many points a day: take the first of the first day and the last of the last.
  const start = points.reduce((best, p) => (away(p, first) < away(best, first) ? p : best));
  const end = points.reduce((best, p) => (away(p, last) <= away(best, last) ? p : best));
  const limit = sameDayWithin(range);
  if (start === end || away(start, first) > limit || away(end, last) > limit) return null;
  return ((end.close - start.close) / start.close) * 100;
}

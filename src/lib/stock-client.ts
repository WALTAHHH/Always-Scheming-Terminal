/**
 * Browser-side access to `/api/stock/<ticker>`, shared by every component that
 * shows quotes (the header ticker bar and the Companies list).
 *
 * The route allows 120 requests a minute per IP. The ticker bar needs every
 * public company (about 45), and it remounts on every page because each page
 * renders its own Header; it asks for all of them in one request (`fetchQuotes`,
 * decision 072). The Companies list asks per company, because it also draws
 * each one's history. This module:
 *
 * - keeps answers for a short while (2 minutes for 1D, the server's own cache
 *   time; 5 minutes for longer ranges), so a remount or a second component
 *   reuses them instead of asking again;
 * - shares one request between callers that ask for the same quote at once;
 * - pauses every request after a rate-limit answer until the server's
 *   Retry-After time has passed, instead of spending more of the budget on
 *   answers that will also be 429;
 * - runs at most MAX_IN_FLIGHT requests at once, with "high" requests (what
 *   the reader is looking at) ahead of "low" ones (ticker bar, background).
 */
import type { StockResponse } from "@/app/api/stock/[ticker]/route";
import type { BatchQuote } from "@/app/api/stock/route";

export interface StockFetchResult {
  /** HTTP status; 0 when the request failed before an answer came back. */
  status: number;
  data: StockResponse | null;
  /** True when no request was made because a rate-limit pause is on. */
  paused?: boolean;
}

export type StockPriority = "high" | "low";

export const MAX_IN_FLIGHT = 6;
/** Pause after a 429 that carries no usable Retry-After header. */
export const DEFAULT_PAUSE_MS = 20_000;
const MAX_PAUSE_MS = 60_000;
const REQUEST_TIMEOUT_MS = 20_000;

/** How long an answer is reused, by range. */
export function cacheMs(range: string): number {
  return range === "1d" ? 2 * 60_000 : 5 * 60_000;
}

interface State {
  cache: Map<string, { at: number; result: StockFetchResult }>;
  inflight: Map<string, Promise<StockFetchResult>>;
  pausedUntil: number;
  active: number;
  waiting: Waiter[];
  /** The header ticker's latest request, for every ticker at once. */
  batch: { list: string; at: number; result: Promise<QuotesResult> } | null;
}

interface Waiter {
  key: string;
  priority: StockPriority;
  start: () => void;
}

function freshState(): State {
  return { cache: new Map(), inflight: new Map(), pausedUntil: 0, active: 0, waiting: [], batch: null };
}

let state = freshState();

/** Tests only: forget cached answers, pauses and queued work. */
export function resetStockClient(): void {
  state = freshState();
}

/** Milliseconds until requests resume after a rate-limit answer (0 when not paused). */
export function stockPauseRemaining(now = Date.now()): number {
  return Math.max(0, state.pausedUntil - now);
}

function key(ticker: string, range: string): string {
  return `${ticker.toUpperCase()}:${range}`;
}

function pauseFor(retryAfter: string | null): number {
  const seconds = Number(retryAfter);
  if (!retryAfter || !Number.isFinite(seconds) || seconds <= 0) return DEFAULT_PAUSE_MS;
  return Math.min(seconds * 1000, MAX_PAUSE_MS);
}

function enqueue(s: State, entry: Waiter): void {
  if (entry.priority === "high") {
    // Ahead of every low request, behind earlier high ones.
    const firstLow = s.waiting.findIndex((w) => w.priority === "low");
    if (firstLow === -1) s.waiting.push(entry);
    else s.waiting.splice(firstLow, 0, entry);
  } else {
    s.waiting.push(entry);
  }
}

function acquire(s: State, key: string, priority: StockPriority): Promise<void> {
  if (s.active < MAX_IN_FLIGHT) {
    s.active++;
    return Promise.resolve();
  }
  return new Promise((resolve) => enqueue(s, { key, priority, start: () => resolve() }));
}

/** A reader joining a queued ticker-bar request moves it up with them. */
function promote(s: State, key: string): void {
  const i = s.waiting.findIndex((w) => w.key === key && w.priority === "low");
  if (i === -1) return;
  const [entry] = s.waiting.splice(i, 1);
  enqueue(s, { ...entry, priority: "high" });
}

function release(s: State): void {
  const next = s.waiting.shift();
  if (next) next.start(); // the slot passes straight to the next request
  else s.active--;
}

/** A cached answer that is still fresh, without making a request. */
export function peekStock(ticker: string, range: string, now = Date.now()): StockFetchResult | null {
  const hit = state.cache.get(key(ticker, range));
  return hit && now - hit.at < cacheMs(range) ? hit.result : null;
}

/**
 * Quote and history for one ticker and range. Never throws. While a rate-limit
 * pause is on, answers `{ status: 429 }` at once without asking the server.
 */
export function fetchStock(
  ticker: string,
  range: string,
  priority: StockPriority = "high"
): Promise<StockFetchResult> {
  const s = state;
  const k = key(ticker, range);
  const cached = peekStock(ticker, range);
  if (cached) return Promise.resolve(cached);
  const pending = s.inflight.get(k);
  if (pending) {
    if (priority === "high") promote(s, k);
    return pending;
  }
  if (Date.now() < s.pausedUntil) return Promise.resolve({ status: 429, data: null, paused: true });

  const run = (async (): Promise<StockFetchResult> => {
    await acquire(s, k, priority);
    try {
      // The pause may have started while this request waited for a slot.
      if (Date.now() < s.pausedUntil) return { status: 429, data: null, paused: true };
      const res = await fetch(`/api/stock/${encodeURIComponent(ticker)}?range=${encodeURIComponent(range)}`, {
        // A request that never answers would hold its slot, and every later
        // caller of the same quote, for good.
        signal: typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(REQUEST_TIMEOUT_MS) : undefined,
      });
      if (res.status === 429) {
        s.pausedUntil = Math.max(s.pausedUntil, Date.now() + pauseFor(res.headers.get("Retry-After")));
        return { status: 429, data: null };
      }
      const data = res.ok ? ((await res.json()) as StockResponse) : null;
      const result = { status: res.status, data };
      // Keep only real answers: a quote, or a symbol Yahoo does not know.
      if (data && (data.quote || data.unavailable)) s.cache.set(k, { at: Date.now(), result });
      return result;
    } catch {
      return { status: 0, data: null };
    } finally {
      release(s);
      s.inflight.delete(k);
    }
  })();
  s.inflight.set(k, run);
  return run;
}

export interface QuotesResult {
  /** HTTP status; 0 when the request failed before an answer came back. */
  status: number;
  /** By upper-case ticker. A ticker that could not be read is missing. */
  quotes: Map<string, BatchQuote>;
}

/**
 * Today's price for many tickers in one request, for the header ticker. Never
 * throws. The last answer is reused for as long as a 1D quote, so the next
 * page's header asks for nothing.
 */
export function fetchQuotes(tickers: string[]): Promise<QuotesResult> {
  const s = state;
  const list = [...new Set(tickers.map((t) => t.toUpperCase()))].sort().join(",");
  if (s.batch && s.batch.list === list && Date.now() - s.batch.at < cacheMs("1d")) return s.batch.result;
  if (Date.now() < s.pausedUntil) return Promise.resolve({ status: 429, quotes: new Map() });

  const batch = {
    list,
    at: Date.now(),
    result: (async (): Promise<QuotesResult> => {
      const failed = (status: number): QuotesResult => {
        if (s.batch === batch) s.batch = null; // not kept: the next call asks again
        return { status, quotes: new Map() };
      };
      await acquire(s, `batch:${list}`, "low");
      try {
        const res = await fetch(`/api/stock?tickers=${encodeURIComponent(list)}`, {
          signal: typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(REQUEST_TIMEOUT_MS) : undefined,
        });
        if (res.status === 429) {
          s.pausedUntil = Math.max(s.pausedUntil, Date.now() + pauseFor(res.headers.get("Retry-After")));
        }
        if (!res.ok) return failed(res.status);
        const data = (await res.json()) as { quotes: BatchQuote[] };
        return { status: res.status, quotes: new Map(data.quotes.map((q) => [q.ticker, q])) };
      } catch {
        return failed(0);
      } finally {
        release(s);
      }
    })(),
  };
  s.batch = batch;
  return batch.result;
}

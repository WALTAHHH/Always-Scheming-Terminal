import { NextRequest, NextResponse } from "next/server";
import YahooFinance from "yahoo-finance2";
import { rateLimit, getClientIP, RATE_LIMITS } from "@/lib/rate-limit";
import {
  buildQuoteFromChartMeta,
  isUnavailableSymbolMessage,
  quoteHasPrice,
  type ChartMeta,
} from "@/lib/stock-quote";
import {
  buildFxRate,
  fxConversionFor,
  type FxRate,
} from "@/lib/fx";

const yahooFinance = new YahooFinance({ suppressNotices: ["yahooSurvey"] });

// Helper to safely extract number values from yahoo-finance2 responses
// (some fields return {} instead of undefined when missing)
function toNumber(val: unknown): number | null {
  if (typeof val === "number" && !isNaN(val)) return val;
  return null;
}

// Yahoo Finance quote response shape (fields we use)
interface YahooQuote {
  symbol?: string;
  regularMarketPrice?: number;
  regularMarketChange?: number;
  regularMarketChangePercent?: number;
  marketCap?: number;
  regularMarketPreviousClose?: number;
  fiftyTwoWeekHigh?: number;
  fiftyTwoWeekLow?: number;
  currency?: string;
  exchange?: string;
}

// Yahoo Finance chart response shape
interface YahooChartQuote {
  date: Date | string;
  close?: number | null;
}

interface YahooChart {
  quotes?: YahooChartQuote[];
  meta?: ChartMeta;
}

export interface StockQuote {
  ticker: string;
  price: number;
  change: number;
  changePercent: number;
  marketCap: number;
  previousClose: number;
  fiftyTwoWeekHigh: number;
  fiftyTwoWeekLow: number;
  currency: string;
  exchange: string;
}

export interface StockHistory {
  date: string;
  close: number;
}

export interface StockFundamentals {
  // Revenue & Growth
  revenue: number | null;
  revenueGrowth: number | null;
  
  // Margins
  grossMargin: number | null;
  operatingMargin: number | null;
  profitMargin: number | null;
  
  // Valuation
  trailingPE: number | null;
  forwardPE: number | null;
  priceToBook: number | null;
  priceToSales: number | null;
  evToRevenue: number | null;
  evToEbitda: number | null;
  pegRatio: number | null;
  
  // Balance Sheet
  totalCash: number | null;
  totalDebt: number | null;
  freeCashFlow: number | null;
  
  // Other
  beta: number | null;
  sharesOutstanding: number | null;
  enterpriseValue: number | null;
}

export interface StockResponse {
  quote: StockQuote | null;
  history: StockHistory[];
  fundamentals?: StockFundamentals | null;
  /**
   * Spot FX rate that converts the quote currency to USD, present only for a
   * non-USD quote whose pair Yahoo could resolve. `null` when the quote is USD
   * or the FX lookup had no usable rate — the drawer then keeps local currency.
   */
  fx?: FxRate | null;
  error?: string;
  /**
   * True when the symbol has no data (delisted / renamed / unknown). This is
   * NOT an error: the UI renders a placeholder quietly instead of surfacing a
   * failed fetch. Distinct from `error`, which is reserved for genuine faults.
   */
  unavailable?: boolean;
  cached?: boolean;
}

// ── In-memory cache ──
interface CacheEntry {
  data: StockResponse;
  timestamp: number;
}

const cache = new Map<string, CacheEntry>();

// Cache TTL by range (in ms)
const CACHE_TTL: Record<string, number> = {
  "1d": 2 * 60 * 1000,      // 2 min for intraday
  "5d": 5 * 60 * 1000,      // 5 min for 1 week
  "1mo": 5 * 60 * 1000,     // 5 min
  "3mo": 10 * 60 * 1000,    // 10 min
  "ytd": 10 * 60 * 1000,    // 10 min
  "1y": 15 * 60 * 1000,     // 15 min
  "5y": 30 * 60 * 1000,     // 30 min for long-term
  "fundamentals": 60 * 60 * 1000, // 1 hour for fundamentals (changes infrequently)
};

function getCacheKey(ticker: string, range: string): string {
  return `${ticker.toUpperCase()}:${range}`;
}

function getFromCache(key: string, ttl: number): StockResponse | null {
  const entry = cache.get(key);
  if (!entry) return null;
  
  if (Date.now() - entry.timestamp > ttl) {
    cache.delete(key);
    return null;
  }
  
  return { ...entry.data, cached: true };
}

function setCache(key: string, data: StockResponse): void {
  cache.set(key, { data, timestamp: Date.now() });
  
  // Prune old entries if cache gets too large (> 100 entries)
  if (cache.size > 100) {
    const now = Date.now();
    for (const [k, v] of cache.entries()) {
      if (now - v.timestamp > 30 * 60 * 1000) {
        cache.delete(k);
      }
    }
  }
}

// Helper to get start of year
function getYTDStart(): Date {
  const now = new Date();
  return new Date(now.getFullYear(), 0, 1);
}

// Fundamentals cache (separate from price cache)
const fundamentalsCache = new Map<string, CacheEntry>();

function getFundamentalsFromCache(ticker: string): StockFundamentals | null {
  const key = `fundamentals:${ticker.toUpperCase()}`;
  const entry = fundamentalsCache.get(key);
  if (!entry) return null;
  
  if (Date.now() - entry.timestamp > CACHE_TTL.fundamentals) {
    fundamentalsCache.delete(key);
    return null;
  }
  
  return entry.data as unknown as StockFundamentals;
}

function setFundamentalsCache(ticker: string, data: StockFundamentals): void {
  const key = `fundamentals:${ticker.toUpperCase()}`;
  fundamentalsCache.set(key, { data: data as unknown as StockResponse, timestamp: Date.now() });
}

// Fetch fundamentals from quoteSummary
async function fetchFundamentals(ticker: string): Promise<StockFundamentals | null> {
  try {
    const summary = await yahooFinance.quoteSummary(ticker, {
      modules: ["financialData", "defaultKeyStatistics"],
    });
    
    const fd = summary.financialData;
    const ks = summary.defaultKeyStatistics;
    
    return {
      // Revenue & Growth
      revenue: toNumber(fd?.totalRevenue),
      revenueGrowth: toNumber(fd?.revenueGrowth),
      
      // Margins
      grossMargin: toNumber(fd?.grossMargins),
      operatingMargin: toNumber(fd?.operatingMargins),
      profitMargin: toNumber(fd?.profitMargins),
      
      // Valuation
      trailingPE: toNumber(ks?.trailingPE),
      forwardPE: toNumber(ks?.forwardPE),
      priceToBook: toNumber(ks?.priceToBook),
      priceToSales: toNumber(ks?.priceToSalesTrailing12Months),
      evToRevenue: toNumber(ks?.enterpriseToRevenue),
      evToEbitda: toNumber(ks?.enterpriseToEbitda),
      pegRatio: toNumber(ks?.pegRatio),
      
      // Balance Sheet
      totalCash: toNumber(fd?.totalCash),
      totalDebt: toNumber(fd?.totalDebt),
      freeCashFlow: toNumber(fd?.freeCashflow),
      
      // Other
      beta: toNumber(ks?.beta),
      sharesOutstanding: toNumber(ks?.sharesOutstanding),
      enterpriseValue: toNumber(ks?.enterpriseValue),
    };
  } catch (error) {
    console.error(`Fundamentals fetch error for ${ticker}:`, error);
    return null;
  }
}

// ── FX cache ──
// A separate short-lived cache keyed by Yahoo FX symbol, so converting a page
// full of foreign tickers does not re-hit Yahoo for the same pair. 10 min is
// well within "spot rate for the chart is fine for v1".
const FX_TTL = 10 * 60 * 1000;
const fxCache = new Map<string, { rate: FxRate; timestamp: number }>();

/**
 * Fetch (or reuse) the spot USD rate for a non-USD quote currency. Returns
 * `null` for USD, an unmappable currency, or when Yahoo has no usable rate —
 * never throws, so a flaky FX endpoint degrades to "show local currency"
 * instead of failing the whole quote.
 */
async function fetchFxRate(currency: string): Promise<FxRate | null> {
  const conversion = fxConversionFor(currency);
  if (!conversion) return null;

  const cached = fxCache.get(conversion.ticker);
  if (cached && Date.now() - cached.timestamp < FX_TTL) {
    return cached.rate;
  }

  try {
    const raw = await yahooFinance.quote(conversion.ticker);
    const rate = buildFxRate(currency, raw);
    if (rate) {
      fxCache.set(conversion.ticker, { rate, timestamp: Date.now() });
      return rate;
    }
  } catch (error) {
    console.error(`FX fetch error for ${conversion.ticker}:`, error);
  }
  return null;
}

// Map range strings to yahoo-finance2 period format
const RANGE_MAP: Record<string, { period1: Date; interval: "1d" | "1wk" | "1mo" | "1h" | "5m" }> = {
  "1d": { period1: new Date(Date.now() - 1 * 24 * 60 * 60 * 1000), interval: "5m" },
  "5d": { period1: new Date(Date.now() - 5 * 24 * 60 * 60 * 1000), interval: "1h" },
  "1mo": { period1: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000), interval: "1d" },
  "3mo": { period1: new Date(Date.now() - 90 * 24 * 60 * 60 * 1000), interval: "1d" },
  "ytd": { period1: getYTDStart(), interval: "1d" },
  "1y": { period1: new Date(Date.now() - 365 * 24 * 60 * 60 * 1000), interval: "1wk" },
  "5y": { period1: new Date(Date.now() - 5 * 365 * 24 * 60 * 60 * 1000), interval: "1mo" },
};

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ ticker: string }> }
): Promise<NextResponse<StockResponse | { error: string }>> {
  // Rate limiting
  const clientIP = getClientIP(request);
  const rateLimitResult = rateLimit(`stock:${clientIP}`, RATE_LIMITS.stock);
  if (!rateLimitResult.success) {
    return NextResponse.json(
      { error: "Rate limit exceeded. Please try again later." },
      { 
        status: 429,
        headers: {
          "X-RateLimit-Remaining": "0",
          "X-RateLimit-Reset": String(rateLimitResult.resetTime),
          "Retry-After": String(Math.ceil((rateLimitResult.resetTime - Date.now()) / 1000)),
        }
      }
    );
  }

  const { ticker } = await params;
  const { searchParams } = new URL(request.url);
  const range = searchParams.get("range") || "1mo";
  const includeFundamentals = searchParams.get("fundamentals") === "true";

  const cacheKey = getCacheKey(ticker, range);
  const ttl = CACHE_TTL[range] || CACHE_TTL["1mo"];

  // Check cache first
  const cached = getFromCache(cacheKey, ttl);
  if (cached) {
    // If fundamentals requested, add them (may be cached separately)
    if (includeFundamentals) {
      let fundamentals = getFundamentalsFromCache(ticker);
      if (!fundamentals) {
        fundamentals = await fetchFundamentals(ticker);
        if (fundamentals) {
          setFundamentalsCache(ticker, fundamentals);
        }
      }
      return NextResponse.json({ ...cached, fundamentals });
    }
    return NextResponse.json(cached);
  }

  try {
    // Fetch quote and historical data in parallel. allSettled (not all) so a
    // throw from one endpoint — which is what Yahoo does for a delisted symbol —
    // does not discard the data the other endpoint returned.
    const [quoteResult, chartResult] = await Promise.allSettled([
      yahooFinance.quote(ticker),
      yahooFinance.chart(ticker, {
        period1: RANGE_MAP[range]?.period1 || RANGE_MAP["1mo"].period1,
        interval: RANGE_MAP[range]?.interval || "1d",
      }),
    ]);

    const chart =
      chartResult.status === "fulfilled" ? (chartResult.value as YahooChart) : null;

    const history: StockHistory[] = (chart?.quotes || [])
      .filter((item): item is YahooChartQuote & { close: number } =>
        item.close !== null && item.close !== undefined
      )
      .map((item) => ({
        date: new Date(item.date).toISOString().split("T")[0],
        close: item.close,
      }));

    // Prefer the quote endpoint, but only when it actually carries a price: for
    // symbols Yahoo no longer covers it resolves to `{}` (see quoteHasPrice).
    // In that case — and when it throws — recover a quote from the chart meta
    // instead of bailing with "No quote data".
    let quote: StockQuote | null = null;
    if (quoteResult.status === "fulfilled" && quoteHasPrice(quoteResult.value)) {
      const q = quoteResult.value as YahooQuote;
      quote = {
        ticker: q.symbol || ticker,
        price: q.regularMarketPrice || 0,
        change: q.regularMarketChange || 0,
        changePercent: q.regularMarketChangePercent || 0,
        marketCap: q.marketCap || 0,
        previousClose: q.regularMarketPreviousClose || 0,
        fiftyTwoWeekHigh: q.fiftyTwoWeekHigh || 0,
        fiftyTwoWeekLow: q.fiftyTwoWeekLow || 0,
        currency: q.currency || "USD",
        exchange: q.exchange || "",
      };
    } else {
      quote = buildQuoteFromChartMeta(ticker, chart?.meta);
    }

    if (!quote) {
      // No usable price anywhere. If BOTH endpoints failed outright we cannot
      // tell *why* from here — re-throw so the catch below classifies it
      // (delisted symbol → `unavailable`, genuine fault → `error`). Only when
      // at least one endpoint answered and simply had no price is the symbol
      // definitively unavailable.
      if (quoteResult.status === "rejected" && chartResult.status === "rejected") {
        throw quoteResult.reason ?? new Error("Stock endpoints returned no data");
      }

      // Report `unavailable` (not `error`) so the UI shows a placeholder without
      // logging a failed fetch, and don't cache it so it recovers if it returns.
      return NextResponse.json({ quote: null, history, unavailable: true });
    }

    // Resolve a spot FX rate for a non-USD quote so the drawer can offer a
    // "Show in USD" view. Failures degrade to `null` (local currency), never a
    // failed quote.
    const fx = await fetchFxRate(quote.currency);

    const response: StockResponse = { quote, history, fx };

    // Cache successful responses
    setCache(cacheKey, response);

    // Fetch fundamentals if requested
    if (includeFundamentals) {
      let fundamentals = getFundamentalsFromCache(ticker);
      if (!fundamentals) {
        fundamentals = await fetchFundamentals(ticker);
        if (fundamentals) {
          setFundamentalsCache(ticker, fundamentals);
        }
      }
      return NextResponse.json({ ...response, fundamentals });
    }

    return NextResponse.json(response);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error";

    // A thrown delisted/unknown-symbol error from either endpoint is expected
    // for stale tickers — report it as unavailable, not as a fault.
    if (isUnavailableSymbolMessage(message)) {
      return NextResponse.json({ quote: null, history: [], unavailable: true });
    }

    console.error(`Stock API error for ${ticker}:`, error);
    return NextResponse.json({
      quote: null,
      history: [],
      error: message,
    });
  }
}

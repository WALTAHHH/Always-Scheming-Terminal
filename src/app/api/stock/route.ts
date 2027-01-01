import { NextRequest, NextResponse } from "next/server";
import YahooFinance from "yahoo-finance2";
import { rateLimit, getClientIP, RATE_LIMITS } from "@/lib/rate-limit";
import {
  buildQuoteFromChartMeta,
  isUnavailableSymbolMessage,
  quoteHasPrice,
  stockRangeWindow,
  type ChartMeta,
} from "@/lib/stock-quote";

export const runtime = "nodejs";

const yahooFinance = new YahooFinance({ suppressNotices: ["yahooSurvey"] });

/** Price only. Charts and company figures stay on `/api/stock/<ticker>`. */
export interface BatchQuote {
  ticker: string;
  quote: { price: number; currency: string; changePercent: number } | null;
  /** The symbol has no data (delisted, renamed, unknown). Not an error. */
  unavailable?: boolean;
}

const MAX_TICKERS = 100;
/** Chart lookups per request. Symbols past this are left out, and asked again next time. */
const MAX_CHART_LOOKUPS = 10;
const SYMBOL = /^[A-Z0-9.^=-]{1,20}$/;
const TTL_MS = 2 * 60 * 1000;
const MAX_CACHED = 500;
const cache = new Map<string, { at: number; value: BatchQuote }>();

/** For a symbol the quote call has no price for: the chart call may still know it. */
async function fromChart(ticker: string): Promise<BatchQuote | null> {
  try {
    const chart = (await yahooFinance.chart(ticker, stockRangeWindow("1d"))) as { meta?: ChartMeta };
    const q = buildQuoteFromChartMeta(ticker, chart.meta);
    if (!q) return { ticker, quote: null, unavailable: true };
    return { ticker, quote: { price: q.price, currency: q.currency, changePercent: q.changePercent } };
  } catch (error) {
    if (isUnavailableSymbolMessage(error instanceof Error ? error.message : error)) {
      return { ticker, quote: null, unavailable: true };
    }
    return null;
  }
}

/**
 * `GET /api/stock?tickers=TTWO,EA`: today's price for many companies in one
 * request and, mostly, one call to Yahoo. The header ticker uses it; it used
 * to make one request per company (decision 072). A ticker that could not be
 * read this time is left out of `quotes`.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const limit = rateLimit(`stock:${getClientIP(request)}`, RATE_LIMITS.stock);
  if (!limit.success) {
    return NextResponse.json(
      { error: "Rate limit exceeded. Please try again later." },
      { status: 429, headers: { "Retry-After": String(Math.ceil((limit.resetTime - Date.now()) / 1000)) } }
    );
  }

  const raw = new URL(request.url).searchParams.get("tickers") ?? "";
  const tickers = [...new Set(raw.split(",").map((t) => t.trim().toUpperCase()).filter(Boolean))];
  if (tickers.length === 0 || tickers.length > MAX_TICKERS || !tickers.every((t) => SYMBOL.test(t))) {
    return NextResponse.json({ error: `tickers must be 1 to ${MAX_TICKERS} symbols, separated by commas` }, { status: 400 });
  }

  const now = Date.now();
  const found = new Map<string, BatchQuote>();
  for (const t of tickers) {
    const hit = cache.get(t);
    if (hit && now - hit.at < TTL_MS) found.set(t, hit.value);
  }
  const missing = tickers.filter((t) => !found.has(t));

  if (missing.length > 0) {
    const fresh: BatchQuote[] = [];
    try {
      // One odd field on one symbol must not fail the whole batch.
      const rows = (await yahooFinance.quote(missing, { return: "array" }, { validateResult: false })) as Array<{
        symbol?: string;
        regularMarketPrice?: number;
        regularMarketChangePercent?: number;
        currency?: string;
      }>;
      const bySymbol = new Map(rows.map((r) => [r.symbol?.toUpperCase(), r]));
      const noPrice: string[] = [];
      for (const ticker of missing) {
        const row = bySymbol.get(ticker);
        if (row && quoteHasPrice(row)) {
          fresh.push({
            ticker,
            quote: {
              price: row.regularMarketPrice!,
              currency: row.currency || "USD",
              changePercent: row.regularMarketChangePercent || 0,
            },
          });
        } else noPrice.push(ticker);
      }
      for (const r of await Promise.all(noPrice.slice(0, MAX_CHART_LOOKUPS).map(fromChart))) if (r) fresh.push(r);
    } catch (error) {
      console.error("Batch quote error:", error);
      if (found.size === 0) return NextResponse.json({ error: "Quotes are not available right now" }, { status: 502 });
    }
    if (cache.size + fresh.length > MAX_CACHED) cache.clear();
    for (const value of fresh) {
      cache.set(value.ticker, { at: now, value });
      found.set(value.ticker, value);
    }
  }

  return NextResponse.json({ quotes: tickers.flatMap((t) => found.get(t) ?? []) });
}

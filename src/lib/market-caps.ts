/**
 * The daily refresh of entities.market_cap_b (decision 034): one Yahoo call for
 * every listed company, one for the exchange rates, then a dated value in
 * billions of USD on each company.
 */
import { buildFxRate, fxConversionFor, marketCapUsd } from "./fx";

export interface CapQuote {
  symbol?: string;
  currency?: string;
  marketCap?: number;
  regularMarketPrice?: number;
}

export interface MarketCapDeps {
  /** Listed companies that have a ticker. */
  listed: () => Promise<Array<{ id: string; canonical_name: string; ticker: string }>>;
  /** Quotes for many symbols at once. Unknown symbols are left out. */
  quotes: (symbols: string[]) => Promise<CapQuote[]>;
  save: (id: string, capB: number, asOf: string) => Promise<void>;
}

export interface MarketCapRun {
  updated: number;
  /** Companies left as they were: no market cap or no exchange rate from Yahoo, or a failed write. */
  skipped: string[];
}

const bySymbol = (quotes: CapQuote[]) => new Map(quotes.filter((q) => q?.symbol).map((q) => [q.symbol!.toUpperCase(), q]));

/** Billions, to four significant digits: 0.05196, 22.8, 4976. */
export function capInBillions(usd: number): number {
  return Number((usd / 1e9).toPrecision(4));
}

export async function refreshMarketCaps(deps: MarketCapDeps, now: Date = new Date()): Promise<MarketCapRun> {
  const companies = await deps.listed();
  if (companies.length === 0) return { updated: 0, skipped: [] };

  const quotes = bySymbol(await deps.quotes([...new Set(companies.map((c) => c.ticker))]));
  const pairs = new Set<string>();
  for (const q of quotes.values()) {
    const pair = fxConversionFor(q.currency)?.ticker;
    if (pair) pairs.add(pair);
  }
  const rates = pairs.size ? bySymbol(await deps.quotes([...pairs])) : new Map<string, CapQuote>();

  const asOf = now.toISOString();
  const run: MarketCapRun = { updated: 0, skipped: [] };
  for (const company of companies) {
    const q = quotes.get(company.ticker.toUpperCase());
    // Without a currency the figure cannot be read as dollars.
    const pair = q?.currency ? fxConversionFor(q.currency)?.ticker : undefined;
    const fx = pair ? buildFxRate(q!.currency!, rates.get(pair.toUpperCase()), asOf) : null;
    const usd = q?.currency ? marketCapUsd(q.marketCap, q.currency, fx) : null;
    if (usd === null) {
      run.skipped.push(company.canonical_name);
      continue;
    }
    try {
      await deps.save(company.id, capInBillions(usd), asOf);
      run.updated++;
    } catch (error) {
      console.error(`[market-caps] ${company.canonical_name}:`, error);
      run.skipped.push(company.canonical_name);
    }
  }
  return run;
}

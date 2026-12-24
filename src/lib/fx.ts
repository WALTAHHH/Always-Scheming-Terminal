/**
 * Pure helpers for converting a non-USD stock quote into USD.
 *
 * The drawer lets a reader flip a "Show in USD" switch for companies quoted in
 * another currency (Toyota in JPY, Embracer in SEK, …). Yahoo exposes a spot
 * FX pair per currency (e.g. `JPYUSD=X` = USD per 1 JPY), which we fetch through
 * the same `yahoo-finance2` client already used for quotes and cache briefly.
 *
 * Everything here is side-effect free so the conversion rules — including the
 * LSE-pence quirk — are unit-testable without a DOM or network.
 */

/** A Yahoo FX pair plus the multiplier needed to reach USD. */
export interface FxConversion {
  /** Yahoo FX symbol, e.g. `"JPYUSD=X"`. */
  ticker: string;
  /**
   * Multiplier applied to the live FX rate. `1` for a normal currency; `0.01`
   * for LSE pence (`GBp`/`GBX`), where Yahoo quotes the price in pence but the
   * FX pair is priced per pound.
   */
  unitScale: number;
}

/** A resolved spot rate that converts a quote currency into USD. */
export interface FxRate {
  /** Quote currency exactly as Yahoo reported it (e.g. `"JPY"`, `"GBp"`). */
  currency: string;
  /** Yahoo FX symbol fetched, e.g. `"JPYUSD=X"`. */
  ticker: string;
  /** USD per 1 unit of `currency` at fetch time (already includes `unitScale`). */
  rate: number;
  /** ISO timestamp of when the rate was fetched. */
  asOf: string;
}

/** How to display a quote after (optionally) converting it to USD. */
export interface UsdDisplay {
  /** True when converted (USD) values should be shown instead of local ones. */
  active: boolean;
  /** Currency code to format values with. */
  currency: string;
  /** Multiplier from a local value to the display value (`1` when inactive, except for pence). */
  rate: number;
}

const PENCE_TICKER = "GBPUSD=X";

/**
 * Map a quote currency to the Yahoo FX pair that converts one unit of it to
 * USD. Returns `null` for USD (nothing to convert) or a blank currency.
 *
 * `GBp` (Yahoo's exact casing for LSE pence) and `GBX` are special-cased: the
 * quoted price is in pence, so the per-pound rate is scaled by 1/100.
 */
export function fxConversionFor(
  currency: string | null | undefined
): FxConversion | null {
  const raw = (currency ?? "").trim();
  if (!raw) return null;
  if (raw === "GBp" || raw.toUpperCase() === "GBX") {
    return { ticker: PENCE_TICKER, unitScale: 0.01 };
  }
  const code = raw.toUpperCase();
  if (code === "USD") return null;
  return { ticker: `${code}USD=X`, unitScale: 1 };
}

/**
 * Extract a usable spot rate from a Yahoo FX quote response. The *quote*
 * endpoint resolves to `{}` for pairs it does not serve, so callers must gate on
 * a real, positive number rather than mere truthiness (mirrors `quoteHasPrice`).
 */
export function parseFxRate(quote: unknown): number | null {
  const price = (quote as { regularMarketPrice?: unknown } | null | undefined)
    ?.regularMarketPrice;
  return typeof price === "number" && Number.isFinite(price) && price > 0
    ? price
    : null;
}

/**
 * Build a {@link FxRate} from a raw Yahoo FX quote, applying the currency's
 * `unitScale`. Returns `null` when the currency needs no conversion (USD) or the
 * response carried no usable rate — so the drawer falls back to local currency
 * rather than showing a wrong number.
 */
export function buildFxRate(
  currency: string,
  yahooQuote: unknown,
  asOf: string = new Date().toISOString()
): FxRate | null {
  const conversion = fxConversionFor(currency);
  if (!conversion) return null;
  const raw = parseFxRate(yahooQuote);
  if (raw === null) return null;
  return {
    currency,
    ticker: conversion.ticker,
    rate: raw * conversion.unitScale,
    asOf,
  };
}

/**
 * A quote's market cap in USD, or `null` when it is missing or no rate is known.
 *
 * Yahoo gives the cap in the main currency even when the price is in pence, so
 * the pence scale inside `fx.rate` is taken back out.
 */
export function marketCapUsd(
  marketCap: number | null | undefined,
  currency: string | null | undefined,
  fx: Pick<FxRate, "rate"> | null | undefined
): number | null {
  if (typeof marketCap !== "number" || !Number.isFinite(marketCap) || marketCap <= 0) return null;
  const conversion = fxConversionFor(currency);
  if (!conversion) return marketCap;
  if (!fx || !Number.isFinite(fx.rate) || fx.rate <= 0) return null;
  return (marketCap * fx.rate) / conversion.unitScale;
}

/**
 * Decide what currency the drawer should render and the multiplier to apply to
 * every local value. The USD view is only ever active when the user asked for it
 * AND the quote is non-USD AND a usable rate exists — otherwise the original
 * local figures are shown, with London pence turned into pounds (321p is
 * £3.21, not £321).
 */
export function resolveUsdDisplay(
  quoteCurrency: string | null | undefined,
  showUsd: boolean,
  fx: FxRate | null | undefined
): UsdDisplay {
  const local = quoteCurrency && quoteCurrency.trim() ? quoteCurrency : "USD";
  const isNonUsd = local.toUpperCase() !== "USD";
  const active =
    showUsd && isNonUsd && !!fx && Number.isFinite(fx.rate) && fx.rate > 0;
  if (active) return { active, currency: "USD", rate: (fx as FxRate).rate };
  const unitScale = fxConversionFor(local)?.unitScale ?? 1;
  return unitScale === 1
    ? { active, currency: local, rate: 1 }
    : { active, currency: "GBP", rate: unitScale };
}

/** `display.rate` for a market cap: see marketCapUsd for why pence differ. */
export function marketCapRate(quoteCurrency: string | null | undefined, display: Pick<UsdDisplay, "rate">): number {
  return display.rate / (fxConversionFor(quoteCurrency)?.unitScale ?? 1);
}

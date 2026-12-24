import { describe, it, expect } from "vitest";
import {
  fxConversionFor,
  parseFxRate,
  buildFxRate,
  resolveUsdDisplay,
  marketCapRate,
  marketCapUsd,
} from "./fx";

/**
 * Unit tests for the optional "Show in USD" conversion used by CompanyDrawer
 * (t_4ced94a8). Covers the currency→pair mapping (including the LSE-pence
 * quirk), rate parsing, and the rule that decides when the USD view is active.
 */

describe("fxConversionFor", () => {
  it("needs no conversion for USD or a blank currency", () => {
    expect(fxConversionFor("USD")).toBeNull();
    expect(fxConversionFor("usd")).toBeNull();
    expect(fxConversionFor("")).toBeNull();
    expect(fxConversionFor(null)).toBeNull();
    expect(fxConversionFor(undefined)).toBeNull();
  });

  it("maps a plain currency to its Yahoo USD pair with unit scale 1", () => {
    expect(fxConversionFor("JPY")).toEqual({ ticker: "JPYUSD=X", unitScale: 1 });
    expect(fxConversionFor("SEK")).toEqual({ ticker: "SEKUSD=X", unitScale: 1 });
    expect(fxConversionFor("jpy")).toEqual({ ticker: "JPYUSD=X", unitScale: 1 });
    expect(fxConversionFor("  EUR ")).toEqual({ ticker: "EURUSD=X", unitScale: 1 });
  });

  it("scales LSE pence (GBp / GBX) down by 100 against the per-pound pair", () => {
    // Yahoo quotes LSE prices in pence as "GBp"; the FX pair is per pound.
    expect(fxConversionFor("GBp")).toEqual({ ticker: "GBPUSD=X", unitScale: 0.01 });
    expect(fxConversionFor("GBX")).toEqual({ ticker: "GBPUSD=X", unitScale: 0.01 });
    // A genuine pound quote is NOT scaled.
    expect(fxConversionFor("GBP")).toEqual({ ticker: "GBPUSD=X", unitScale: 1 });
  });
});

describe("parseFxRate", () => {
  it("rejects the empty object Yahoo returns for uncovered pairs", () => {
    expect(parseFxRate({})).toBeNull();
    expect(parseFxRate(undefined)).toBeNull();
    expect(parseFxRate(null)).toBeNull();
  });

  it("rejects zero, non-finite and non-numeric rates", () => {
    expect(parseFxRate({ regularMarketPrice: 0 })).toBeNull();
    expect(parseFxRate({ regularMarketPrice: Number.NaN })).toBeNull();
    expect(parseFxRate({ regularMarketPrice: "0.0067" })).toBeNull();
    expect(parseFxRate({ regularMarketPrice: Number.POSITIVE_INFINITY })).toBeNull();
  });

  it("accepts a positive finite rate", () => {
    expect(parseFxRate({ regularMarketPrice: 0.0067 })).toBe(0.0067);
    expect(parseFxRate({ regularMarketPrice: 1.27 })).toBe(1.27);
  });
});

describe("buildFxRate", () => {
  it("returns null for USD or an unserviceable response", () => {
    expect(buildFxRate("USD", { regularMarketPrice: 1 })).toBeNull();
    expect(buildFxRate("JPY", {})).toBeNull();
    expect(buildFxRate("JPY", undefined)).toBeNull();
  });

  it("builds a JPY rate straight from the pair", () => {
    const fx = buildFxRate("JPY", { regularMarketPrice: 0.0067 }, "2026-12-06T00:00:00.000Z");
    expect(fx).toEqual({
      currency: "JPY",
      ticker: "JPYUSD=X",
      rate: 0.0067,
      asOf: "2026-12-06T00:00:00.000Z",
    });
  });

  it("applies the pence scale for GBp", () => {
    const fx = buildFxRate("GBp", { regularMarketPrice: 1.27 });
    expect(fx?.ticker).toBe("GBPUSD=X");
    expect(fx?.rate).toBeCloseTo(0.0127, 10);
  });
});

describe("resolveUsdDisplay", () => {
  const jpy = { currency: "JPY", ticker: "JPYUSD=X", rate: 0.0067, asOf: "x" };

  it("stays on local currency while the toggle is off (default)", () => {
    expect(resolveUsdDisplay("JPY", false, jpy)).toEqual({
      active: false,
      currency: "JPY",
      rate: 1,
    });
  });

  it("activates USD for a non-USD quote with a usable rate and the toggle on", () => {
    expect(resolveUsdDisplay("JPY", true, jpy)).toEqual({
      active: true,
      currency: "USD",
      rate: 0.0067,
    });
  });

  it("never converts a USD quote", () => {
    expect(resolveUsdDisplay("USD", true, jpy)).toEqual({
      active: false,
      currency: "USD",
      rate: 1,
    });
  });

  it("falls back to local currency when no usable rate exists", () => {
    expect(resolveUsdDisplay("JPY", true, null)).toEqual({
      active: false,
      currency: "JPY",
      rate: 1,
    });
    expect(resolveUsdDisplay("JPY", true, { ...jpy, rate: 0 })).toEqual({
      active: false,
      currency: "JPY",
      rate: 1,
    });
  });

  it("defaults a missing currency to USD (no toggle, no conversion)", () => {
    expect(resolveUsdDisplay(undefined, true, jpy)).toEqual({
      active: false,
      currency: "USD",
      rate: 1,
    });
  });
});

describe("marketCapUsd", () => {
  it("keeps USD, converts other currencies", () => {
    expect(marketCapUsd(4e10, "USD", null)).toBe(4e10);
    expect(marketCapUsd(3e12, "HKD", { rate: 0.128 })).toBeCloseTo(3.84e11, -3);
  });

  it("reads a pence quote's cap as pounds, as Yahoo gives it", () => {
    // Everplay, 2026-12-24: 321p a share, market cap £462.5M.
    expect(marketCapUsd(462_544_352, "GBp", { rate: 0.0128 })).toBeCloseTo(592_056_770.56, 0);
  });

  it("gives null for no cap or no rate, never a local figure as if in dollars", () => {
    expect(marketCapUsd(0, "USD", null)).toBeNull();
    expect(marketCapUsd(undefined, "USD", null)).toBeNull();
    expect(marketCapUsd(1e12, "JPY", null)).toBeNull();
  });
});

describe("pence quotes in local currency", () => {
  it("shows pounds, and leaves the market cap in pounds", () => {
    const display = resolveUsdDisplay("GBp", false, null);
    expect(display).toEqual({ active: false, currency: "GBP", rate: 0.01 });
    expect(321 * display.rate).toBeCloseTo(3.21);
    expect(marketCapRate("GBp", display)).toBe(1);
    expect(marketCapRate("JPY", resolveUsdDisplay("JPY", false, null))).toBe(1);
  });
});

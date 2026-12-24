import { afterEach, describe, expect, it, vi } from "vitest";
import { refreshMarketCaps, type CapQuote, type MarketCapDeps } from "./market-caps";

const NOW = new Date("2026-12-24T08:10:00Z");
const company = (name: string, ticker: string) => ({ id: name.toLowerCase(), canonical_name: name, ticker });

function setUp(companies: ReturnType<typeof company>[], known: CapQuote[]) {
  const saved: Record<string, [number, string]> = {};
  const deps: MarketCapDeps = {
    listed: async () => companies,
    quotes: vi.fn(async (symbols: string[]) => known.filter((q) => symbols.includes(q.symbol!))),
    save: async (id, capB, asOf) => void (saved[id] = [capB, asOf]),
  };
  return { deps, saved };
}

afterEach(() => vi.restoreAllMocks());

describe("refreshMarketCaps", () => {
  it("saves dated USD values, converting won and London pence quotes", async () => {
    const { deps, saved } = setUp(
      [company("Unity", "U"), company("Krafton", "259960.KS"), company("Everplay", "EVPL.L")],
      [
        { symbol: "U", currency: "USD", marketCap: 22_800_000_000 },
        { symbol: "259960.KS", currency: "KRW", marketCap: 8_701_710_000_000 },
        { symbol: "EVPL.L", currency: "GBp", marketCap: 462_544_352 },
        { symbol: "KRWUSD=X", regularMarketPrice: 0.00075 },
        { symbol: "GBPUSD=X", regularMarketPrice: 1.28 },
      ]
    );
    expect(await refreshMarketCaps(deps, NOW)).toEqual({ updated: 3, skipped: [] });
    const at = NOW.toISOString();
    expect(saved).toEqual({ unity: [22.8, at], krafton: [6.526, at], everplay: [0.5921, at] });
    expect(deps.quotes).toHaveBeenCalledTimes(2); // one for companies, one for rates
  });

  it("leaves a company alone when Yahoo has no cap, no rate, no currency or no quote", async () => {
    const { deps, saved } = setUp(
      [company("Frozen", "WBD"), company("NoRate", "7974.T"), company("NoCurrency", "X"), company("Gone", "KWS.L")],
      [
        { symbol: "WBD", currency: "USD", marketCap: 0 },
        { symbol: "7974.T", currency: "JPY", marketCap: 1e13 },
        { symbol: "X", marketCap: 1e13 },
      ]
    );
    expect(await refreshMarketCaps(deps, NOW)).toEqual({ updated: 0, skipped: ["Frozen", "NoRate", "NoCurrency", "Gone"] });
    expect(saved).toEqual({});
  });

  it("carries on after a failed write", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { deps } = setUp(
      [company("A", "A"), company("B", "B")],
      [{ symbol: "A", currency: "USD", marketCap: 1e9 }, { symbol: "B", currency: "USD", marketCap: 1e9 }]
    );
    const save = deps.save;
    deps.save = async (id, ...rest) => (id === "a" ? Promise.reject(new Error("no")) : save(id, ...rest));
    expect(await refreshMarketCaps(deps, NOW)).toEqual({ updated: 1, skipped: ["A"] });
  });
});

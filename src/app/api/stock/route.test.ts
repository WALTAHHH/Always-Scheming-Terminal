import { beforeEach, describe, expect, it, vi } from "vitest";

const yahoo = vi.hoisted(() => ({ quote: vi.fn(), chart: vi.fn() }));
vi.mock("yahoo-finance2", () => ({
  default: class {
    quote = yahoo.quote;
    chart = yahoo.chart;
  },
}));

let GET: typeof import("./route").GET;
let ip = 0;
const call = (query: string, from = `10.0.0.${++ip}`) =>
  GET(new Request(`http://localhost/api/stock${query}`, { headers: { "x-forwarded-for": from, "x-real-ip": from } }) as never);
const row = (symbol: string, price = 10) => ({ symbol, regularMarketPrice: price, regularMarketChangePercent: 1.5, currency: "USD" });

beforeEach(async () => {
  vi.resetModules(); // an empty cache for each test
  ({ GET } = await import("./route"));
  yahoo.quote.mockReset();
  yahoo.chart.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("GET /api/stock?tickers=", () => {
  it("answers every ticker from one Yahoo call, then from its cache", async () => {
    yahoo.quote.mockResolvedValue([row("TTWO", 200), row("EA", 100)]);
    const body = await (await call("?tickers=ttwo,EA,EA")).json();
    expect(body.quotes).toEqual([
      { ticker: "TTWO", quote: { price: 200, currency: "USD", changePercent: 1.5 } },
      { ticker: "EA", quote: { price: 100, currency: "USD", changePercent: 1.5 } },
    ]);
    expect(yahoo.quote).toHaveBeenCalledTimes(1);
    expect(yahoo.quote.mock.calls[0][0]).toEqual(["TTWO", "EA"]);
    expect(yahoo.chart).not.toHaveBeenCalled();
    await call("?tickers=EA,TTWO");
    expect(yahoo.quote).toHaveBeenCalledTimes(1);
  });

  it("uses the chart's price, or says unavailable, for a symbol without a quote", async () => {
    yahoo.quote.mockResolvedValue([row("TTWO")]);
    yahoo.chart.mockImplementation(async (t: string) => {
      if (t === "OLD") throw new Error("No data found, symbol may be delisted");
      if (t === "DOWN") throw new Error("fetch failed");
      return { meta: { symbol: t, regularMarketPrice: 7, currency: "SEK" } };
    });
    const { quotes } = await (await call("?tickers=TTWO,HALT,OLD,DOWN")).json();
    expect(quotes.slice(1)).toEqual([
      { ticker: "HALT", quote: { price: 7, currency: "SEK", changePercent: 0 } },
      { ticker: "OLD", quote: null, unavailable: true },
    ]); // DOWN is left out, so it is asked again next time
  });

  it("looks up at most 10 charts for one request", async () => {
    yahoo.quote.mockResolvedValue([]);
    yahoo.chart.mockResolvedValue({ meta: {} });
    await call(`?tickers=${Array.from({ length: 50 }, (_, i) => `X${i}`).join(",")}`);
    expect(yahoo.chart).toHaveBeenCalledTimes(10);
  });

  it("answers 502 when Yahoo fails, and keeps nothing", async () => {
    yahoo.quote.mockRejectedValueOnce(new Error("fetch failed"));
    expect((await call("?tickers=EA")).status).toBe(502);
    yahoo.quote.mockResolvedValue([row("EA")]);
    expect((await call("?tickers=EA")).status).toBe(200);
  });

  it("refuses a missing, malformed or oversized list without calling Yahoo", async () => {
    const many = Array.from({ length: 101 }, (_, i) => `T${i}`).join(",");
    for (const q of ["", "?tickers=", "?tickers=EA,<b>", `?tickers=${many}`]) {
      expect((await call(q)).status).toBe(400);
    }
    expect(yahoo.quote).not.toHaveBeenCalled();
  });

  it("limits requests per visitor", async () => {
    yahoo.quote.mockResolvedValue([row("EA")]);
    for (let i = 0; i < 120; i++) expect((await call("?tickers=EA", "10.9.9.9")).status).toBe(200);
    const res = await call("?tickers=EA", "10.9.9.9");
    expect(res.status).toBe(429);
    expect(Number(res.headers.get("Retry-After"))).toBeGreaterThan(0);
  });
});

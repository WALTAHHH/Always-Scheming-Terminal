// @vitest-environment jsdom

// The header ticker asks for every price in one request, reuses the answer on
// the next page, leaves the server alone while the tab is hidden, and comes
// back once a rate-limit pause is over.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";

vi.mock("./CompanyDrawer", () => ({ openCompanyDrawer: vi.fn() }));

import { TickerBar } from "./TickerBar";
import { resetStockClient } from "@/lib/stock-client";

const entities = [
  { canonical_name: "Take-Two Interactive", ticker: "TTWO" },
  { canonical_name: "Electronic Arts", ticker: "EA" },
];
let limited = false;
let hidden = false;
let currencies: Record<string, string> = {};
const stockCalls: string[] = [];

beforeEach(() => {
  resetStockClient();
  limited = false;
  hidden = false;
  vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
  currencies = {};
  stockCalls.length = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string) => {
      const url = String(input);
      if (url.startsWith("/api/v1/entities")) return new Response(JSON.stringify({ data: entities }));
      if (url.startsWith("/api/stock?tickers=")) {
        stockCalls.push(url);
        if (limited) return new Response("{}", { status: 429, headers: { "Retry-After": "10" } });
        const tickers = new URL(url, "http://x").searchParams.get("tickers")!.split(",");
        return new Response(
          JSON.stringify({
            quotes: tickers.map((t) => ({ ticker: t, quote: { price: 50, changePercent: 2, currency: currencies[t] ?? "USD" } })),
          })
        );
      }
      return new Response("{}", { status: 404 });
    })
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const ttwo = () => screen.getAllByTitle(/^TTWO ·/)[0].getAttribute("title");

describe("TickerBar quotes", () => {
  it("shows a price in the currency it is quoted in", async () => {
    currencies = { TTWO: "GBp", EA: "JPY" };
    render(<TickerBar />);
    await waitFor(() => expect(ttwo()).toBe("TTWO · 50p · ▲+2.00%"));
    expect(screen.getAllByTitle(/^EA ·/)[0].getAttribute("title")).toContain("¥50");
  });

  it("asks for every price in one request, and nothing again on the next page", async () => {
    render(<TickerBar />);
    await waitFor(() => expect(ttwo()).toBe("TTWO · $50.00 · ▲+2.00%"));
    expect(stockCalls).toEqual(["/api/stock?tickers=EA%2CTTWO"]);
    cleanup();
    render(<TickerBar />);
    await waitFor(() => expect(ttwo()).toBe("TTWO · $50.00 · ▲+2.00%"));
    expect(stockCalls).toHaveLength(1);
  });

  it("fetches a rate-limited quote again once the pause is over", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    limited = true;
    render(<TickerBar />);
    await waitFor(() => expect(ttwo()).toBe("TTWO · – · –"));
    limited = false;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(11_000);
    });
    await waitFor(() => expect(ttwo()).toBe("TTWO · $50.00 · ▲+2.00%"));
  });

  it("does not ask again while the tab is hidden, and catches up on return", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<TickerBar />);
    await waitFor(() => expect(stockCalls).toHaveLength(1));
    const setHidden = (value: boolean) => {
      hidden = value;
      document.dispatchEvent(new Event("visibilitychange"));
    };
    setHidden(true);
    await act(async () => void (await vi.advanceTimersByTimeAsync(60 * 60_000)));
    expect(stockCalls).toHaveLength(1);
    await act(async () => setHidden(false));
    await waitFor(() => expect(stockCalls).toHaveLength(2));
  });
});

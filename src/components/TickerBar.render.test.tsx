// @vitest-environment jsdom

// The header ticker shares quotes with the Companies list through
// src/lib/stock-client.ts, so a remount on the next page asks for nothing new,
// and a rate-limited quote comes back once the pause is over.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";

vi.mock("./CompanyDrawer", () => ({ openCompanyDrawer: vi.fn() }));

import { TickerBar } from "./TickerBar";
import { resetStockClient } from "@/lib/stock-client";

const entities = [
  { canonical_name: "Take-Two Interactive", ticker: "TTWO" },
  { canonical_name: "Electronic Arts", ticker: "EA" },
];
let limited = new Set<string>();
let currencies: Record<string, string> = {};
const stockCalls: string[] = [];

beforeEach(() => {
  resetStockClient();
  limited = new Set();
  currencies = {};
  stockCalls.length = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string) => {
      const url = String(input);
      if (url.startsWith("/api/v1/entities")) return new Response(JSON.stringify({ data: entities }));
      const m = url.match(/^\/api\/stock\/([^?]+)/);
      if (m) {
        stockCalls.push(url);
        const t = decodeURIComponent(m[1]);
        if (limited.has(t)) return new Response("{}", { status: 429, headers: { "Retry-After": "10" } });
        return new Response(JSON.stringify({ quote: { price: 50, changePercent: 2, currency: currencies[t] ?? "USD" }, history: [] }));
      }
      return new Response("{}", { status: 404 });
    })
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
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

  it("asks for each ticker's 1D quote once, and nothing again on the next page", async () => {
    render(<TickerBar />);
    await waitFor(() => expect(ttwo()).toBe("TTWO · $50.00 · ▲+2.00%"));
    expect(stockCalls.sort()).toEqual(["/api/stock/EA?range=1d", "/api/stock/TTWO?range=1d"]);
    cleanup();
    render(<TickerBar />);
    await waitFor(() => expect(ttwo()).toBe("TTWO · $50.00 · ▲+2.00%"));
    expect(stockCalls).toHaveLength(2);
  });

  it("fetches a rate-limited quote again once the pause is over", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    limited = new Set(["TTWO"]);
    render(<TickerBar />);
    await waitFor(() => expect(ttwo()).toBe("TTWO · – · –"));
    limited = new Set();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(11_000);
    });
    await waitFor(() => expect(ttwo()).toBe("TTWO · $50.00 · ▲+2.00%"));
  });
});

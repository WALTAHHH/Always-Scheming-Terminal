// @vitest-environment jsdom

// Companies list (approved Companies redesign, part 1): dense rows, My list
// from the watchlist, segment lists, sorting, and a one-line AS Index.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

vi.mock("./CompanyDrawer", () => ({ openCompanyDrawer: vi.fn() }));

import { CompanyList, MAX_QUOTE_ATTEMPTS, formatPrice } from "./CompanyList";
import { openCompanyDrawer } from "./CompanyDrawer";

const ent = (id: string, name: string, ticker: string, segment: string) => ({
  id, canonical_name: name, entity_type: "company", ticker, exchange: null, is_public: true,
  parent_id: null, description: null, ir_url: null, sec_url: null, segment, market_cap_b: null, entity_aliases: [],
});
const entities = [
  ent("tt", "Take-Two Interactive", "TTWO", "Major Western Publishers"),
  ent("ea", "Electronic Arts", "EA", "Major Western Publishers"),
  ent("nx", "Nexon", "3659.T", "Major Asian Publishers"),
  ent("kr", "Krafton", "259960.KS", "Major Asian Publishers"),
];
const quotes: Record<string, number> = { TTWO: 4, EA: -1, "3659.T": 9 }; // Krafton has no quote
let stockStatus: Record<string, number> = {};
let stockHang = false; // stock requests never answer, to look at a retry in flight

let watched: string[] = ["tt"];
let signedIn = true;
const calls: { url: string; method: string }[] = [];

beforeEach(() => {
  watched = ["tt"];
  signedIn = true;
  stockStatus = {};
  stockHang = false;
  calls.length = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, method: init?.method ?? "GET" });
      if (url.startsWith("/api/v1/entities")) return new Response(JSON.stringify({ data: entities }));
      if (url.startsWith("/api/v1/watchlist")) {
        if (!signedIn) return new Response("{}", { status: 401 });
        if (init?.method === "POST") {
          watched.push(JSON.parse(String(init.body)).entity_id);
          return new Response("{}");
        }
        return new Response(
          JSON.stringify({
            data: watched.map((id) => ({ id, entity_id: id, created_at: null, entity: { ...entities.find((e) => e.id === id)! } })),
          })
        );
      }
      const m = url.match(/^\/api\/stock\/([^?]+)/);
      if (m) {
        const t = decodeURIComponent(m[1]);
        if (stockHang) return new Promise<Response>(() => {});
        if (stockStatus[t]) return new Response(JSON.stringify({ error: "Rate limit exceeded" }), { status: stockStatus[t] });
        if (!(t in quotes)) return new Response(JSON.stringify({ quote: null, history: [] }));
        return new Response(
          JSON.stringify({
            quote: { price: 100, change: 1, changePercent: quotes[t], currency: "USD", marketCap: 1e10 },
            history: [{ date: "a", close: 100 }, { date: "b", close: 100 * (1 + quotes[t] / 100) }],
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
});

const rowTickers = () =>
  screen.getAllByTestId("company-row").map((r) => r.querySelector("span span")?.textContent);

describe("CompanyList", () => {
  it("opens on My list when the watchlist has companies", async () => {
    render(<CompanyList items={[]} range="1mo" onRangeChange={() => {}} />);
    await waitFor(() => expect(rowTickers()).toEqual(["TTWO"]));
    expect(screen.getByRole("button", { name: "★ My list · 1" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("shows All and segment lists, sorted by change with no-quote rows at the bottom", async () => {
    render(<CompanyList items={[]} range="1mo" onRangeChange={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "All · 4" }));
    await waitFor(() => expect(rowTickers()).toEqual(["3659.T", "TTWO", "EA"]));
    expect(screen.getByTestId("company-row-noquote").textContent).toMatch(/Krafton/);
    fireEvent.click(screen.getByRole("button", { name: "Asian · 2" }));
    await waitFor(() => expect(rowTickers()).toEqual(["3659.T"]));
  });

  it("re-sorts by name", async () => {
    render(<CompanyList items={[]} range="1mo" onRangeChange={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "All · 4" }));
    await waitFor(() => expect(rowTickers()).toHaveLength(3));
    fireEvent.change(screen.getByLabelText("Sort companies"), { target: { value: "name" } });
    expect(rowTickers()).toEqual(["EA", "3659.T", "TTWO"]);
  });

  it("stars a company into My list", async () => {
    render(<CompanyList items={[]} range="1mo" onRangeChange={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "All · 4" }));
    fireEvent.click(await screen.findByRole("button", { name: "Add Electronic Arts to my list" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "★ My list · 2" })).toBeTruthy());
    expect(calls.some((c) => c.method === "POST" && c.url === "/api/v1/watchlist")).toBe(true);
  });

  it("opens the company drawer from a row", async () => {
    render(<CompanyList items={[]} range="1mo" onRangeChange={() => {}} />);
    await waitFor(() => expect(rowTickers()).toEqual(["TTWO"]));
    const row = screen.getAllByTestId("company-row")[0];
    fireEvent.click(within(row).getAllByRole("button")[0]);
    expect(openCompanyDrawer).toHaveBeenCalledWith("Take-Two Interactive");
  });

  it("has no My list or stars when signed out, and opens on All", async () => {
    signedIn = false;
    render(<CompanyList items={[]} range="1mo" onRangeChange={() => {}} />);
    await waitFor(() => expect(rowTickers()).toHaveLength(3));
    expect(screen.queryByRole("button", { name: /My list/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /to my list/ })).toBeNull();
  });

  it("shows the AS Index as one line that opens the index view", async () => {
    const onOpen = vi.fn();
    render(<CompanyList items={[]} range="1mo" onRangeChange={() => {}} asIndex={{ change: 4.1, onOpen }} />);
    const line = screen.getByTestId("as-index-line");
    expect(line.textContent).toMatch(/AS Primitives Index▲4\.1%/);
    fireEvent.click(line);
    expect(onOpen).toHaveBeenCalledOnce();
  });

  it("fetches each ticker once per range, and again for a new range", async () => {
    const { rerender } = render(<CompanyList items={[]} range="1mo" onRangeChange={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "All · 4" }));
    await waitFor(() => expect(rowTickers()).toHaveLength(3));
    fireEvent.click(screen.getByRole("button", { name: "Asian · 2" }));
    fireEvent.click(screen.getByRole("button", { name: "All · 4" }));
    await waitFor(() => expect(rowTickers()).toHaveLength(3));
    const ttwo = () => calls.filter((c) => c.url.startsWith("/api/stock/TTWO")).map((c) => c.url);
    expect(ttwo()).toEqual(["/api/stock/TTWO?range=1mo&interval=1d"]);
    rerender(<CompanyList items={[]} range="1y" onRangeChange={() => {}} />);
    await waitFor(() => expect(ttwo()).toHaveLength(2));
    expect(ttwo()[1]).toBe("/api/stock/TTWO?range=1y&interval=1wk");
  });

  it("loads only My list's quotes before the reader picks another list", async () => {
    render(<CompanyList items={[]} range="1mo" onRangeChange={() => {}} />);
    await waitFor(() => expect(rowTickers()).toEqual(["TTWO"]));
    expect(calls.filter((c) => c.url.startsWith("/api/stock/")).map((c) => c.url)).toEqual([
      "/api/stock/TTWO?range=1mo&interval=1d",
    ]);
  });

  it("retries a rate-limited quote after 30 seconds and keeps the row's star", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      stockStatus = { TTWO: 429 };
      render(<CompanyList items={[]} range="1mo" onRangeChange={() => {}} />);
      const row = await screen.findByTestId("company-row-noquote");
      expect(row.textContent).toMatch(/no quote right now/);
      expect(within(row).getByRole("button", { name: "Remove Take-Two Interactive from my list" })).toBeTruthy();
      stockStatus = {};
      await vi.advanceTimersByTimeAsync(30_000);
      await waitFor(() => expect(rowTickers()).toEqual(["TTWO"]));
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps a failed row in place while its retry is in flight", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      stockStatus = { TTWO: 429 };
      render(<CompanyList items={[]} range="1mo" onRangeChange={() => {}} />);
      await screen.findByTestId("company-row-noquote");
      stockHang = true;
      await vi.advanceTimersByTimeAsync(30_000);
      await waitFor(() => expect(calls.filter((c) => c.url.startsWith("/api/stock/TTWO"))).toHaveLength(2));
      expect(screen.getByTestId("company-row-noquote").textContent).toMatch(/no quote right now/);
      expect(screen.queryAllByTestId("company-row")).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops retrying a quote after four tries", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      stockStatus = { TTWO: 429 };
      render(<CompanyList items={[]} range="1mo" onRangeChange={() => {}} />);
      await screen.findByTestId("company-row-noquote");
      const ttwo = () => calls.filter((c) => c.url.startsWith("/api/stock/TTWO")).length;
      for (let i = 0; i < 6; i++) {
        await vi.advanceTimersByTimeAsync(30_000);
      }
      await waitFor(() => expect(ttwo()).toBe(MAX_QUOTE_ATTEMPTS));
      await vi.advanceTimersByTimeAsync(120_000);
      expect(ttwo()).toBe(MAX_QUOTE_ATTEMPTS);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("formatPrice", () => {
  it("shows London pence as pence, not pounds", () => {
    const q = (price: number, currency: string) => ({ price, change: 0, changePercent: 0, currency, marketCap: 0 });
    expect(formatPrice(q(300, "GBp"))).toBe("300p");
    expect(formatPrice(q(1234.5, "GBp"))).toBe("1,235p");
    expect(formatPrice(q(12.5, "USD"))).toBe("$12.50");
    expect(formatPrice(q(312000, "KRW"))).toBe("₩312,000");
  });
});

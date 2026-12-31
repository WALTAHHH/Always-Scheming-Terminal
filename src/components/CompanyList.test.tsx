// @vitest-environment jsdom

// Companies list (approved Companies redesign, part 1): dense rows, My list
// from the watchlist, segment lists, sorting, and a one-line AS Index.

import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

vi.mock("./CompanyDrawer", () => ({ openCompanyDrawer: vi.fn() }));

import { CompanyList, MAX_QUOTE_ATTEMPTS, formatPrice } from "./CompanyList";
import { openCompanyDrawer } from "./CompanyDrawer";
import { resetStockClient } from "@/lib/stock-client";

const ent = (id: string, name: string, ticker: string, segment: string) => ({
  id, canonical_name: name, entity_type: "company", ticker, exchange: null, is_public: true,
  ir_url: null, sec_url: null, segment, market_cap_b: null, entity_aliases: [],
});
const entities = [
  ent("tt", "Take-Two Interactive", "TTWO", "Major Western Publishers"),
  ent("ea", "Electronic Arts", "EA", "Major Western Publishers"),
  ent("nx", "Nexon", "3659.T", "Major Asian Publishers"),
  ent("kr", "Krafton", "259960.KS", "Major Asian Publishers"),
];
const quotes: Record<string, number> = {
  TTWO: 4,
  EA: -1,
  "3659.T": 9, // Krafton has no quote
  "^GSPC": 2,
  "^NDX": 3,
  ESPO: 5,
  HERO: -2,
  METV: 1,
  GAMR: 0.5,
  NERD: -0.5,
};
const BENCH = ["^GSPC", "^NDX", "ESPO", "HERO", "METV", "GAMR", "NERD"];
const isBench = (url: string) => BENCH.some((b) => url.startsWith(`/api/stock/${encodeURIComponent(b)}?`));
let stockStatus: Record<string, number> = {};
let stockHang = false; // stock requests never answer, to look at a retry in flight
let hangTickers = new Set<string>(); // these tickers' requests never answer
let held = new Map<string, () => void>(); // these tickers' requests answer when released

let currencies: Record<string, { currency: string; marketCap: number; fx: { rate: number } | null }> = {};

let watched: string[] = ["tt"];
let signedIn = true;
const calls: { url: string; method: string }[] = [];

beforeEach(() => {
  resetStockClient();
  watched = ["tt"];
  signedIn = true;
  stockStatus = {};
  currencies = {};
  stockHang = false;
  hangTickers = new Set();
  held = new Map();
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
        if (stockHang || hangTickers.has(t)) return new Promise<Response>(() => {});
        // Held by ticker ("EA") or by ticker and range ("EA@1mo").
        const r = url.match(/[?&]range=([^&]+)/)?.[1];
        const hk = held.has(`${t}@${r}`) ? `${t}@${r}` : held.has(t) ? t : null;
        if (hk) await new Promise<void>((resolve) => held.set(hk, resolve));
        if (stockStatus[t]) return new Response(JSON.stringify({ error: "Rate limit exceeded" }), { status: stockStatus[t] });
        if (!(t in quotes)) return new Response(JSON.stringify({ quote: null, history: [] }));
        return new Response(
          JSON.stringify({
            quote: { price: 100 * (1 + quotes[t] / 100), change: 1, changePercent: quotes[t], currency: "USD", marketCap: 1e10, ...currencies[t] },
            fx: currencies[t]?.fx ?? null,
            history: [
              // On 1D the window opens after the previous close (100), halfway to today's move.
              { date: "a", close: url.includes("range=1d") ? 100 * (1 + quotes[t] / 200) : 100 },
              { date: "b", close: 100 * (1 + quotes[t] / 100) },
            ],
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
  screen.getAllByTestId("company-row").map((r) => r.querySelector('[data-testid="row-ticker"]')?.textContent);

describe("CompanyList", () => {
  it("opens on My list when the watchlist has companies", async () => {
    render(<CompanyList items={[]} range="1mo" onRangeChange={() => {}} />);
    await waitFor(() => expect(rowTickers()).toEqual(["TTWO"]));
    expect(screen.getByRole("button", { name: "★ My list · 1" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("opens All A to Z, with a company that has no quote at its letter", async () => {
    render(<CompanyList items={[]} range="1mo" onRangeChange={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "All · 4" }));
    await waitFor(() => expect(screen.getByTestId("company-row-noquote")).toBeTruthy());
    await waitFor(() => expect(rowTickers()).toHaveLength(3));
    const all = screen.getAllByTestId(/^company-row/).map((r) => r.querySelector('[data-testid="row-ticker"]')?.textContent);
    expect(all).toEqual(["EA", "259960.KS", "3659.T", "TTWO"]);
    expect((screen.getByLabelText("Sort companies") as HTMLSelectElement).value).toBe("name");
  });

  it("sorts All and segment lists by change, with no-quote rows at the bottom", async () => {
    render(<CompanyList items={[]} range="1mo" onRangeChange={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "All · 4" }));
    fireEvent.change(screen.getByLabelText("Sort companies"), { target: { value: "change" } });
    await waitFor(() => expect(rowTickers()).toEqual(["3659.T", "TTWO", "EA"]));
    const rows = screen.getAllByTestId(/^company-row/);
    expect(rows[rows.length - 1].textContent).toMatch(/Krafton/);
    fireEvent.click(screen.getByRole("button", { name: "Asian · 2" }));
    await waitFor(() => expect(rowTickers()).toEqual(["3659.T"]));
  });

  it("goes back to A to Z from another sort", async () => {
    render(<CompanyList items={[]} range="1mo" onRangeChange={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "All · 4" }));
    fireEvent.change(screen.getByLabelText("Sort companies"), { target: { value: "change" } });
    await waitFor(() => expect(rowTickers()).toEqual(["3659.T", "TTWO", "EA"]));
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
    expect(ttwo()).toEqual(["/api/stock/TTWO?range=1mo"]);
    rerender(<CompanyList items={[]} range="1y" onRangeChange={() => {}} />);
    await waitFor(() => expect(ttwo()).toHaveLength(2));
    expect(ttwo()[1]).toBe("/api/stock/TTWO?range=1y");
  });

  it("loads My list's quotes first, then the rest of All in the background", async () => {
    hangTickers = new Set(["TTWO"]);
    render(<CompanyList items={[]} range="1mo" onRangeChange={() => {}} />);
    await waitFor(() => expect(calls.filter((c) => isBench(c.url))).toHaveLength(BENCH.length));
    const companyCalls = () =>
      calls.filter((c) => c.url.startsWith("/api/stock/") && !isBench(c.url)).map((c) => c.url.split("?")[0]);
    // While My list is still loading, nothing else is fetched.
    expect(companyCalls()).toEqual(["/api/stock/TTWO"]);
    cleanup();
    resetStockClient(); // a fresh page: the hung TTWO request is not shared
    hangTickers = new Set();
    calls.length = 0;
    render(<CompanyList items={[]} range="1mo" onRangeChange={() => {}} />);
    await waitFor(() => expect(companyCalls()).toHaveLength(4));
    expect(companyCalls()[0]).toBe("/api/stock/TTWO");
    // All is already filled when the reader taps it.
    fireEvent.click(screen.getByRole("button", { name: "All · 4" }));
    expect(rowTickers()).toEqual(["EA", "3659.T", "TTWO"]);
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

describe("CompanyList benchmarks", () => {
  const card = (id: string) => screen.getByTestId(`benchmark-${id}`);

  it("shows My list and the benchmarks, gaming ETFs included, with their range change", async () => {
    watched = ["tt", "ea"];
    render(<CompanyList items={[]} range="1mo" onRangeChange={() => {}} />);
    // My list is TTWO +4% and EA -1%, equal weight: +1.5%.
    await waitFor(() => expect(card("mine").textContent).toContain("▲1.5%"));
    expect(card("^GSPC").textContent).toContain("▲2.0%");
    expect(card("^NDX").textContent).toContain("▲3.0%");
    expect(card("ESPO").textContent).toContain("▲5.0%");
    expect(card("HERO").textContent).toContain("▼2.0%");
    expect(card("METV").textContent).toContain("▲1.0%");
    expect(card("GAMR").textContent).toContain("▲0.5%");
    expect(card("NERD").textContent).toContain("▼0.5%");
  });

  it("draws My list, ESPO and the S&P 500 first, and a card toggles its line", async () => {
    render(<CompanyList items={[]} range="1mo" onRangeChange={() => {}} />);
    const lines = () =>
      Array.from(screen.getByTestId("compare-chart").querySelectorAll("polyline")).map((l) =>
        l.getAttribute("data-series")
      );
    await waitFor(() => expect(lines()).toEqual(["mine", "^GSPC", "ESPO"]));
    fireEvent.click(card("^GSPC"));
    expect(lines()).toEqual(["mine", "ESPO"]);
    expect(card("^GSPC").getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(card("HERO"));
    expect(lines()).toEqual(["mine", "ESPO", "HERO"]);
  });

  it("keeps My list's card while another list is on screen", async () => {
    render(<CompanyList items={[]} range="1mo" onRangeChange={() => {}} />);
    await waitFor(() => expect(card("mine").textContent).toContain("▲4.0%"));
    fireEvent.click(screen.getByRole("button", { name: /^Asian/ }));
    await waitFor(() => expect(screen.getAllByTestId("company-row")).toHaveLength(1));
    expect(card("mine").textContent).toContain("▲4.0%");
  });

  it("loads a company starred from search into My list's card while another list is shown", async () => {
    render(<CompanyList items={[]} range="1mo" onRangeChange={() => {}} />);
    await waitFor(() => expect(card("mine").textContent).toContain("▲4.0%"));
    fireEvent.click(screen.getByRole("button", { name: /^Asian/ }));
    await waitFor(() => expect(screen.getAllByTestId("company-row")).toHaveLength(1));
    fireEvent.click(screen.getByRole("button", { name: "＋ Add" }));
    fireEvent.change(screen.getByLabelText("Search companies to add"), { target: { value: "Electronic" } });
    fireEvent.click(screen.getByRole("button", { name: /Electronic Arts/ }));
    // TTWO +4% and EA -1%, equal weight: +1.5%. EA is not on the Asian list.
    await waitFor(() => expect(card("mine").textContent).toContain("▲1.5%"));
    expect(calls.some((c) => c.url.startsWith("/api/stock/EA?"))).toBe(true);
  });

  it("shows My list as loading, not a partial average, until every member has answered", async () => {
    watched = ["tt", "ea"];
    hangTickers = new Set(["EA"]);
    render(<CompanyList items={[]} range="1mo" onRangeChange={() => {}} />);
    await waitFor(() => expect(card("ESPO").textContent).toContain("▲5.0%"));
    await waitFor(() => expect(screen.getAllByTestId("company-row").length).toBeGreaterThan(0));
    expect(card("mine").textContent).toContain("…");
    expect(card("mine").getAttribute("aria-label")).toBe("My list, equal weight, loading");
    const lines = Array.from(screen.getByTestId("compare-chart").querySelectorAll("polyline")).map((l) =>
      l.getAttribute("data-series")
    );
    expect(lines).toEqual(["^GSPC", "ESPO"]);
  });

  it("names each card with its change for screen readers", async () => {
    render(<CompanyList items={[]} range="1mo" onRangeChange={() => {}} />);
    await waitFor(() => expect(card("HERO").getAttribute("aria-label")).toBe("HERO, video games ETF, down 2.0%"));
    expect(card("HERO").getAttribute("aria-pressed")).toBe("false");
  });

  it("on 1D shows each card's day change and ends its line there", async () => {
    render(<CompanyList items={[]} range="1d" onRangeChange={() => {}} />);
    // The mock quote says ESPO is up 5% on the day.
    await waitFor(() => expect(card("ESPO").textContent).toContain("▲5.0%"));
    const line = screen
      .getByTestId("compare-chart")
      .querySelector('polyline[data-series="ESPO"]')!
      .getAttribute("points")!;
    const ys = line.split(" ").map((p) => Number(p.split(",")[1]));
    // Rebased to the previous close, the line starts above the 100 baseline.
    expect(ys[0]).toBeLessThan(Number(screen.getByTestId("compare-chart").querySelector("line")!.getAttribute("y1")));
  });

  it("moves queued background quotes to the fast lane when the reader opens All", async () => {
    hangTickers = new Set(["EA", "3659.T"]); // both background workers stay busy
    render(<CompanyList items={[]} range="1mo" onRangeChange={() => {}} />);
    await waitFor(() => expect(calls.some((c) => c.url.startsWith("/api/stock/3659.T?"))).toBe(true));
    expect(calls.some((c) => c.url.startsWith("/api/stock/259960.KS?"))).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "All · 4" }));
    await waitFor(() => expect(calls.some((c) => c.url.startsWith("/api/stock/259960.KS?"))).toBe(true));
  });

  it("drops queued background quotes for a range the reader has left", async () => {
    held = new Map([["EA", () => {}], ["3659.T", () => {}]]);
    const { rerender } = render(<CompanyList items={[]} range="1mo" onRangeChange={() => {}} />);
    await waitFor(() => expect(calls.some((c) => c.url.startsWith("/api/stock/3659.T?range=1mo"))).toBe(true));
    rerender(<CompanyList items={[]} range="1y" onRangeChange={() => {}} />);
    await waitFor(() => expect(calls.some((c) => c.url.startsWith("/api/stock/TTWO?range=1y"))).toBe(true));
    for (const release of held.values()) release();
    await new Promise((r) => setTimeout(r, 50));
    expect(calls.some((c) => c.url.startsWith("/api/stock/259960.KS?range=1mo"))).toBe(false);
  });

  it("does not fetch a quote again in the background once the fast lane has it", async () => {
    held = new Map([["EA", () => {}], ["3659.T", () => {}]]);
    quotes["259960.KS"] = 1; // answers, so nothing is retried
    onTestFinished(() => {
      delete quotes["259960.KS"];
    });
    render(<CompanyList items={[]} range="1mo" onRangeChange={() => {}} />);
    await waitFor(() => expect(calls.some((c) => c.url.startsWith("/api/stock/3659.T?"))).toBe(true));
    fireEvent.click(screen.getByRole("button", { name: "All · 4" }));
    await waitFor(() => expect(calls.some((c) => c.url.startsWith("/api/stock/259960.KS?"))).toBe(true));
    for (const release of held.values()) release();
    await waitFor(() => expect(rowTickers()).toHaveLength(4));
    await new Promise((r) => setTimeout(r, 50));
    expect(calls.filter((c) => c.url.startsWith("/api/stock/259960.KS?"))).toHaveLength(1);
  });

  it("queues a dropped background quote again when the reader returns to its range", async () => {
    // Only the 1M requests are held, so the 1Y ones cannot take their place.
    held = new Map([["EA@1mo", () => {}], ["3659.T@1mo", () => {}]]);
    const { rerender } = render(<CompanyList items={[]} range="1mo" onRangeChange={() => {}} />);
    await waitFor(() => expect(calls.some((c) => c.url.startsWith("/api/stock/3659.T?range=1mo"))).toBe(true));
    rerender(<CompanyList items={[]} range="1y" onRangeChange={() => {}} />);
    await waitFor(() => expect(calls.some((c) => c.url.startsWith("/api/stock/TTWO?range=1y"))).toBe(true));
    for (const release of held.values()) release();
    held = new Map();
    await new Promise((r) => setTimeout(r, 50));
    rerender(<CompanyList items={[]} range="1mo" onRangeChange={() => {}} />);
    await waitFor(() => expect(calls.some((c) => c.url.startsWith("/api/stock/259960.KS?range=1mo"))).toBe(true));
  });

  it("stops loading the rest of All after a rate-limit answer", async () => {
    stockStatus = { EA: 429 };
    render(<CompanyList items={[]} range="1mo" onRangeChange={() => {}} />);
    await waitFor(() => expect(calls.some((c) => c.url.startsWith("/api/stock/EA?"))).toBe(true));
    await new Promise((r) => setTimeout(r, 100));
    expect(calls.some((c) => c.url.startsWith("/api/stock/259960.KS?"))).toBe(false);
  });

  it("has no My list card when signed out", async () => {
    signedIn = false;
    render(<CompanyList items={[]} range="1mo" onRangeChange={() => {}} />);
    await waitFor(() => expect(card("ESPO").textContent).toContain("▲5.0%"));
    expect(screen.queryByTestId("benchmark-mine")).toBeNull();
  });
});

describe("CompanyList table view", () => {
  const tableTickers = () =>
    within(screen.getByTestId("company-table"))
      .getAllByTestId("company-row")
      .map((r) => r.querySelector('[data-testid="row-ticker"]')?.textContent);

  it("shows a sortable table with the gap to the S&P 500 and the benchmarks beside it", async () => {
    render(<CompanyList items={[]} range="1mo" onRangeChange={() => {}} variant="table" />);
    await waitFor(() => expect(tableTickers()).toEqual(["TTWO"]));
    const row = screen.getAllByTestId("company-row")[0];
    // TTWO +4% over the month, S&P 500 +2%: +2.0% ahead.
    await waitFor(() => expect(within(row).getByTestId("vs-sp").textContent).toBe("▲2.0%"));
    expect(screen.getByTestId("benchmark-^GSPC")).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: /vs S&P 1M/ })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "All · 4" }));
    await waitFor(() => expect(tableTickers()).toEqual(["EA", "3659.T", "TTWO"]));
    expect(screen.getByRole("columnheader", { name: /Company/ }).getAttribute("aria-sort")).toBe("ascending");
    fireEvent.click(within(screen.getByTestId("company-table")).getByRole("button", { name: /^1M/ }));
    expect(tableTickers()).toEqual(["3659.T", "TTWO", "EA"]);
    expect(screen.getByRole("columnheader", { name: /^1M( [↑↓↕])?$/ }).getAttribute("aria-sort")).toBe("descending");
    // The same heading again turns it round; no-quote rows still go last.
    fireEvent.click(within(screen.getByTestId("company-table")).getByRole("button", { name: /^1M/ }));
    expect(tableTickers()).toEqual(["EA", "TTWO", "3659.T"]);
    expect(screen.getByRole("columnheader", { name: /^1M( [↑↓↕])?$/ }).getAttribute("aria-sort")).toBe("ascending");
    const rows = screen.getAllByTestId(/^company-row/);
    expect(rows[rows.length - 1].textContent).toMatch(/Krafton/);
    fireEvent.click(screen.getByRole("button", { name: /^Company/ }));
    expect(tableTickers()).toEqual(["EA", "3659.T", "TTWO"]);
  });

  it("on 1D drops the range column and keeps vs S&P as a plain column", async () => {
    render(<CompanyList items={[]} range="1d" onRangeChange={() => {}} variant="table" />);
    await waitFor(() => expect(tableTickers()).toEqual(["TTWO"]));
    const headers = screen.getAllByRole("columnheader").map((h) => h.textContent?.trim());
    expect(headers.filter((h) => /^1D [↑↓↕]$/.test(h ?? ""))).toHaveLength(1);
    const vs = screen.getByRole("columnheader", { name: /vs S&P 1D/ });
    expect(vs.getAttribute("aria-sort")).toBeNull();
    // Sorting by it marks the 1D column.
    fireEvent.click(within(screen.getByTestId("company-table")).getByRole("button", { name: "1D" }));
    expect(screen.getByRole("columnheader", { name: /^1D( [↑↓↕])?$/ }).getAttribute("aria-sort")).toBe("descending");
  });

  it("shows the live market cap in USD before the stored one", async () => {
    watched = ["nx", "tt"];
    const nexon = entities.find((e) => e.id === "nx") as { market_cap_b: number | null };
    nexon.market_cap_b = 15;
    onTestFinished(() => void (nexon.market_cap_b = null));
    currencies["3659.T"] = { currency: "JPY", marketCap: 2.6e12, fx: { rate: 0.00625 } };
    render(<CompanyList items={[]} range="1mo" onRangeChange={() => {}} variant="table" />);
    await waitFor(() => expect(tableTickers()).toEqual(["3659.T", "TTWO"]));
    const row = (i: number) => screen.getAllByTestId("company-row")[i].textContent;
    await waitFor(() => expect(row(0)).toContain("16B")); // 2.6T yen, not "15B" stored or "2.6T"
    expect(row(1)).toContain("10B");
  });

  it("opens the drawer from a company's name and stars from the first column", async () => {
    render(<CompanyList items={[]} range="1mo" onRangeChange={() => {}} variant="table" />);
    await waitFor(() => expect(tableTickers()).toEqual(["TTWO"]));
    fireEvent.click(screen.getByRole("button", { name: /^Take-Two Interactive/ }));
    expect(openCompanyDrawer).toHaveBeenCalledWith("Take-Two Interactive");
    const star = screen.getByRole("button", { name: "Remove Take-Two Interactive from my list" });
    expect(star.getAttribute("aria-pressed")).toBe("true");
  });
});

describe("CompanyList companies on the chart", () => {
  const lines = () =>
    Array.from(screen.getByTestId("compare-chart").querySelectorAll("polyline")).map((l) => l.getAttribute("data-series"));
  const chartButton = (name: string) => screen.getByRole("button", { name: `Show ${name} on the chart` }) as HTMLButtonElement;

  it("draws a company from its row, and takes it off from the row or the card", async () => {
    render(<CompanyList items={[]} range="1mo" onRangeChange={() => {}} variant="table" />);
    fireEvent.click(await screen.findByRole("button", { name: "All · 4" }));
    await waitFor(() => expect(lines()).toEqual(["mine", "^GSPC", "ESPO"]));
    fireEvent.click(chartButton("Nexon"));
    await waitFor(() => expect(lines()).toEqual(["nx", "mine", "^GSPC", "ESPO"]));
    expect(chartButton("Nexon").getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByTestId("benchmark-nx").textContent).toContain("▲9.0%");
    fireEvent.click(chartButton("Nexon"));
    expect(screen.queryByTestId("benchmark-nx")).toBeNull();
    fireEvent.click(chartButton("Nexon"));
    fireEvent.click(screen.getByRole("button", { name: "Nexon, 3659.T, up 9.0%. Remove from the chart" }));
    expect(lines()).toEqual(["mine", "^GSPC", "ESPO"]);
    expect(chartButton("Nexon").getAttribute("aria-pressed")).toBe("false");
  });

  it("keeps the line when the reader changes list and range", async () => {
    const view = render(<CompanyList items={[]} range="1mo" onRangeChange={() => {}} variant="table" />);
    fireEvent.click(await screen.findByRole("button", { name: "Asian · 2" }));
    await waitFor(() => expect(screen.getAllByTestId("company-row")).toHaveLength(1));
    fireEvent.click(chartButton("Nexon"));
    fireEvent.click(screen.getByRole("button", { name: "★ My list · 1" }));
    hangTickers = new Set(["TTWO"]); // My list never settles, so nothing loads in the background
    view.rerender(<CompanyList items={[]} range="3mo" onRangeChange={() => {}} variant="table" />);
    await waitFor(() => expect(lines()).toContain("nx"));
    expect(calls.some((c) => c.url === "/api/stock/3659.T?range=3mo")).toBe(true);
  });

  it("cannot chart a company with no price history", async () => {
    render(<CompanyList items={[]} range="1mo" onRangeChange={() => {}} variant="table" />);
    fireEvent.click(await screen.findByRole("button", { name: "All · 4" }));
    await waitFor(() => expect(screen.getByTestId("company-row-noquote")).toBeTruthy());
    expect(chartButton("Krafton").disabled).toBe(true);
    expect(chartButton("Nexon").disabled).toBe(false);
  });
});

describe("CompanyList phone sort", () => {
  it("sorts from the column headings, and a second tap turns the order round", async () => {
    render(<CompanyList items={[]} range="1mo" onRangeChange={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "All · 4" }));
    await waitFor(() => expect(rowTickers()).toHaveLength(3));
    const heading = (name: RegExp) => within(screen.getByTestId("company-list-headings")).getByRole("button", { name });
    fireEvent.click(heading(/^1M/));
    expect(rowTickers()).toEqual(["3659.T", "TTWO", "EA"]);
    expect((screen.getByLabelText("Sort companies") as HTMLSelectElement).value).toBe("change");
    fireEvent.click(heading(/^1M/));
    expect(rowTickers()).toEqual(["EA", "TTWO", "3659.T"]);
    fireEvent.click(screen.getByRole("button", { name: /^Lowest first/ }));
    expect(rowTickers()).toEqual(["3659.T", "TTWO", "EA"]);
    // A new column starts its usual way round.
    fireEvent.click(heading(/^1M/));
    fireEvent.click(heading(/^Company/));
    expect(rowTickers()).toEqual(["EA", "3659.T", "TTWO"]);
  });

  it("offers no day-change sort, since rows show the range change", async () => {
    render(<CompanyList items={[]} range="1mo" onRangeChange={() => {}} />);
    const select = await screen.findByLabelText("Sort companies");
    expect(Array.from(select.querySelectorAll("option")).map((o) => o.textContent)).toEqual([
      "Name",
      "Change",
      "Mentions",
      "Market cap",
    ]);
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

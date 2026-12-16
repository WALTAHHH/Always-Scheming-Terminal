// Shared browser access to /api/stock: reuse, sharing, rate-limit pause, slots.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_PAUSE_MS,
  MAX_IN_FLIGHT,
  fetchStock,
  peekStock,
  resetStockClient,
  stockPauseRemaining,
} from "./stock-client";

type Handler = (url: string) => Promise<Response> | Response;
let handler: Handler;
const urls: string[] = [];

const ok = (price = 10) => new Response(JSON.stringify({ quote: { price, changePercent: 1 }, history: [] }));

beforeEach(() => {
  resetStockClient();
  urls.length = 0;
  handler = () => ok();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string) => {
      urls.push(String(input));
      return handler(String(input));
    })
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("fetchStock", () => {
  it("asks once and reuses the answer while it is fresh", async () => {
    vi.useFakeTimers();
    const a = await fetchStock("TTWO", "1d");
    const b = await fetchStock("ttwo", "1d", "low");
    expect(a.data?.quote?.price).toBe(10);
    expect(b).toBe(a);
    expect(urls).toEqual(["/api/stock/TTWO?range=1d"]);
    expect(peekStock("TTWO", "1d")).toBe(a);
    // 1D answers are kept for 2 minutes, then asked again.
    vi.advanceTimersByTime(2 * 60_000);
    expect(peekStock("TTWO", "1d")).toBeNull();
    await fetchStock("TTWO", "1d");
    expect(urls).toHaveLength(2);
  });

  it("keeps each range apart", async () => {
    await fetchStock("EA", "1d");
    await fetchStock("EA", "1mo");
    expect(urls).toEqual(["/api/stock/EA?range=1d", "/api/stock/EA?range=1mo"]);
  });

  it("shares one request between callers asking at the same time", async () => {
    const [a, b] = await Promise.all([fetchStock("EA", "1d"), fetchStock("EA", "1d")]);
    expect(a).toBe(b);
    expect(urls).toHaveLength(1);
  });

  it("encodes index symbols", async () => {
    await fetchStock("^GSPC", "1mo");
    expect(urls).toEqual(["/api/stock/%5EGSPC?range=1mo"]);
  });

  it("does not keep failed answers", async () => {
    handler = () => new Response(JSON.stringify({ quote: null, history: [], error: "boom" }));
    await fetchStock("EA", "1d");
    expect(peekStock("EA", "1d")).toBeNull();
    handler = () => ok();
    await fetchStock("EA", "1d");
    expect(urls).toHaveLength(2);
  });

  it("keeps an unknown-symbol answer, so it is not asked again", async () => {
    handler = () => new Response(JSON.stringify({ quote: null, history: [], unavailable: true }));
    await fetchStock("OLD", "1d");
    await fetchStock("OLD", "1d");
    expect(urls).toHaveLength(1);
  });

  it("answers 0 instead of throwing when the network fails", async () => {
    handler = () => Promise.reject(new TypeError("offline"));
    expect(await fetchStock("EA", "1d")).toEqual({ status: 0, data: null });
  });

  it("pauses every request after a rate-limit answer, for the server's Retry-After", async () => {
    vi.useFakeTimers();
    handler = () => new Response("{}", { status: 429, headers: { "Retry-After": "40" } });
    const first = await fetchStock("EA", "1d");
    expect(first).toEqual({ status: 429, data: null });
    expect(stockPauseRemaining()).toBe(40_000);
    handler = () => ok();
    // Nothing is sent during the pause, for any ticker.
    expect(await fetchStock("TTWO", "1d")).toEqual({ status: 429, data: null, paused: true });
    expect(urls).toHaveLength(1);
    vi.advanceTimersByTime(40_000);
    expect((await fetchStock("TTWO", "1d")).data?.quote?.price).toBe(10);
    expect(urls).toHaveLength(2);
  });

  it("pauses for a default time when Retry-After is missing", async () => {
    vi.useFakeTimers();
    handler = () => new Response("{}", { status: 429 });
    await fetchStock("EA", "1d");
    expect(stockPauseRemaining()).toBe(DEFAULT_PAUSE_MS);
  });

  it(`runs at most ${MAX_IN_FLIGHT} requests at once, the reader's ahead of the ticker bar's`, async () => {
    const waiting: (() => void)[] = [];
    handler = () => new Promise<Response>((resolve) => waiting.push(() => resolve(ok())));
    const low = Array.from({ length: MAX_IN_FLIGHT + 2 }, (_, i) => fetchStock(`L${i}`, "1d", "low"));
    const high = fetchStock("HIGH", "1d", "high");
    await vi.waitFor(() => expect(urls).toHaveLength(MAX_IN_FLIGHT));
    // One slot frees: the reader's request goes before the two queued low ones.
    waiting.shift()!();
    await vi.waitFor(() => expect(urls).toHaveLength(MAX_IN_FLIGHT + 1));
    expect(urls[MAX_IN_FLIGHT]).toBe("/api/stock/HIGH?range=1d");
    while (waiting.length || urls.length < MAX_IN_FLIGHT + 3) {
      waiting.shift()?.();
      await new Promise((r) => setTimeout(r, 0));
    }
    await Promise.all([...low, high]);
    expect(urls).toHaveLength(MAX_IN_FLIGHT + 3);
  });

  it("moves a queued low request up when the reader asks for the same quote", async () => {
    const waiting: (() => void)[] = [];
    handler = () => new Promise<Response>((resolve) => waiting.push(() => resolve(ok())));
    const low = Array.from({ length: MAX_IN_FLIGHT + 2 }, (_, i) => fetchStock(`L${i}`, "1d", "low"));
    await vi.waitFor(() => expect(urls).toHaveLength(MAX_IN_FLIGHT));
    // L7 waits behind L6; the reader asks for L7 too, so it goes first.
    const joined = fetchStock(`L${MAX_IN_FLIGHT + 1}`, "1d", "high");
    waiting.shift()!();
    await vi.waitFor(() => expect(urls).toHaveLength(MAX_IN_FLIGHT + 1));
    expect(urls[MAX_IN_FLIGHT]).toBe(`/api/stock/L${MAX_IN_FLIGHT + 1}?range=1d`);
    while (waiting.length || urls.length < MAX_IN_FLIGHT + 2) {
      waiting.shift()?.();
      await new Promise((r) => setTimeout(r, 0));
    }
    await Promise.all([...low, joined]);
  });

  it("does not send a queued request once a pause has started", async () => {
    const waiting: (() => void)[] = [];
    handler = (url) =>
      url.includes("L0")
        ? new Response("{}", { status: 429, headers: { "Retry-After": "30" } })
        : new Promise<Response>((resolve) => waiting.push(() => resolve(ok())));
    const all = Array.from({ length: MAX_IN_FLIGHT + 1 }, (_, i) => fetchStock(`L${i}`, "1d", "low"));
    const last = await all[MAX_IN_FLIGHT];
    expect(last).toEqual({ status: 429, data: null, paused: true });
    expect(urls).toHaveLength(MAX_IN_FLIGHT);
    for (const w of waiting) w();
    await Promise.all(all);
  });
});

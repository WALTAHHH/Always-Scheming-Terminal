import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

import {
  DEFAULT_TICKER_SPEED,
  LEGACY_SCROLL_KEY,
  readTickerSpeed,
  TICKER_SPEED_KEY,
  TICKER_SPEEDS,
  tickerSeconds,
  writeTickerSpeed,
} from "./ticker-speed";

function memoryStore(init: Record<string, string> = {}) {
  const data = new Map(Object.entries(init));
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
  };
}

describe("ticker speed setting", () => {
  it("defaults to normal, which matches the CSS default loop time", () => {
    expect(readTickerSpeed(memoryStore())).toBe("normal");
    const css = readFileSync(path.resolve(__dirname, "../components/TickerBar.module.css"), "utf-8");
    const cssSeconds = Number(css.match(/--ticker-scroll-duration:\s*([\d.]+)s/)![1]);
    expect(tickerSeconds(DEFAULT_TICKER_SPEED)).toBe(cssSeconds);
  });

  it("orders speeds slowest to fastest after Off", () => {
    expect(TICKER_SPEEDS[0].value).toBe("off");
    expect(tickerSeconds("off")).toBeNull();
    const seconds = TICKER_SPEEDS.slice(1).map((s) => s.seconds!);
    for (let i = 1; i < seconds.length; i++) expect(seconds[i]).toBeLessThan(seconds[i - 1]);
  });

  it("saves and reads back a choice", () => {
    const store = memoryStore();
    writeTickerSpeed("fast", store);
    expect(store.getItem(TICKER_SPEED_KEY)).toBe("fast");
    expect(readTickerSpeed(store)).toBe("fast");
  });

  it("ignores unknown saved values", () => {
    expect(readTickerSpeed(memoryStore({ [TICKER_SPEED_KEY]: "ludicrous" }))).toBe("normal");
  });

  it("keeps a reader's old 'scrolling off' choice", () => {
    expect(readTickerSpeed(memoryStore({ [LEGACY_SCROLL_KEY]: "false" }))).toBe("off");
    expect(readTickerSpeed(memoryStore({ [LEGACY_SCROLL_KEY]: "false", [TICKER_SPEED_KEY]: "slow" }))).toBe("slow");
  });
});

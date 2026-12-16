/**
 * The reader's ticker speed: how fast the stock ticker under the header
 * scrolls. Kept in this browser's localStorage, like the theme, so it needs no
 * account write and applies before the profile loads.
 *
 * Each speed is a full-loop time for the marquee (larger = slower). "normal"
 * matches the CSS default in TickerBar.module.css.
 */

export type TickerSpeed = "off" | "slow" | "normal" | "fast" | "faster";

export const TICKER_SPEEDS: { value: TickerSpeed; label: string; seconds: number | null }[] = [
  { value: "off", label: "Off", seconds: null },
  { value: "slow", label: "Slow", seconds: 120 },
  { value: "normal", label: "Normal", seconds: 72 },
  { value: "fast", label: "Fast", seconds: 45 },
  { value: "faster", label: "Faster", seconds: 28 },
];

export const DEFAULT_TICKER_SPEED: TickerSpeed = "normal";
export const TICKER_SPEED_KEY = "ast-ticker-speed";
/** Older on/off flag; "false" is read as "off" until a speed is chosen. */
export const LEGACY_SCROLL_KEY = "ticker-scroll-enabled";
/** Fired on window when the speed changes in this tab, so the ticker follows at once. */
export const TICKER_SPEED_EVENT = "ast-ticker-speed";

export function isTickerSpeed(value: unknown): value is TickerSpeed {
  return TICKER_SPEEDS.some((s) => s.value === value);
}

/** Loop time in seconds, or null when scrolling is off. */
export function tickerSeconds(speed: TickerSpeed): number | null {
  return TICKER_SPEEDS.find((s) => s.value === speed)?.seconds ?? null;
}

type StorageLike = Pick<Storage, "getItem" | "setItem">;

function storage(): StorageLike | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function readTickerSpeed(store: StorageLike | null = storage()): TickerSpeed {
  if (!store) return DEFAULT_TICKER_SPEED;
  const saved = store.getItem(TICKER_SPEED_KEY);
  if (isTickerSpeed(saved)) return saved;
  if (store.getItem(LEGACY_SCROLL_KEY) === "false") return "off";
  return DEFAULT_TICKER_SPEED;
}

export function writeTickerSpeed(speed: TickerSpeed, store: StorageLike | null = storage()): void {
  store?.setItem(TICKER_SPEED_KEY, speed);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(TICKER_SPEED_EVENT, { detail: speed }));
  }
}

"use client";

import { useCallback, useEffect, useState } from "react";

import {
  DEFAULT_TICKER_SPEED,
  readTickerSpeed,
  TICKER_SPEED_EVENT,
  TICKER_SPEED_KEY,
  writeTickerSpeed,
  type TickerSpeed,
} from "@/lib/ticker-speed";

/**
 * The saved ticker speed, kept in step across the page: the Settings card
 * writes it and the header's ticker changes at once (same tab via a window
 * event, other tabs via the storage event).
 */
export function useTickerSpeed(): [TickerSpeed, (speed: TickerSpeed) => void] {
  // Start from the default on the server and first render, then read storage,
  // so hydration matches.
  const [speed, setSpeedState] = useState<TickerSpeed>(DEFAULT_TICKER_SPEED);

  useEffect(() => {
    setSpeedState(readTickerSpeed());
    const sync = () => setSpeedState(readTickerSpeed());
    const onStorage = (e: StorageEvent) => {
      if (e.key === null || e.key === TICKER_SPEED_KEY) sync();
    };
    window.addEventListener(TICKER_SPEED_EVENT, sync);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(TICKER_SPEED_EVENT, sync);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  const setSpeed = useCallback((next: TickerSpeed) => {
    setSpeedState(next);
    writeTickerSpeed(next);
  }, []);

  return [speed, setSpeed];
}

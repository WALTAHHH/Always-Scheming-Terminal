"use client";

import { useState, useEffect, useCallback, type CSSProperties } from "react";
import { openCompanyDrawer } from "./CompanyDrawer";
import { formatPrice } from "./company-cells";
import styles from "./TickerBar.module.css";
import { useTickerSpeed } from "./useTickerSpeed";
import { tickerSeconds } from "@/lib/ticker-speed";
import { fetchStock, stockPauseRemaining } from "@/lib/stock-client";

type Ticker = string;

interface StockData {
  ticker: Ticker;
  price: number | null;
  currency: string;
  changePercent: number | null;
  loading: boolean;
  error: boolean;
}

interface Entity {
  canonical_name: string;
  ticker: string;
}

export function TickerBar() {
  const [entities, setEntities] = useState<Entity[]>([]);
  const [stocks, setStocks] = useState<StockData[]>([]);
  const [speed] = useTickerSpeed();
  const loopSeconds = tickerSeconds(speed);
  const scrollEnabled = loopSeconds !== null;

  useEffect(() => {
    const fetchEntities = async () => {
      try {
        const res = await fetch('/api/v1/entities?public=true');
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        const entities = data.data || [];
        setEntities(entities);
        setStocks(entities.map((entity: Entity) => ({
          ticker: entity.ticker,
          price: null,
          currency: "USD",
          changePercent: null,
          loading: true,
          error: false,
        })));
      } catch (error) {
        console.error('Failed to fetch entities:', error);
      }
    };
    fetchEntities();
  }, []);

  const fetchAll = useCallback(async () => {
    const results = await Promise.all(entities.map((entity) => fetchStock(entity.ticker, "1d", "low")));
    setStocks((prev) =>
      prev.map((stock, idx) => {
        const data = results[idx]?.data;
        if (data?.quote) {
          return {
            ...stock,
            price: data.quote.price ?? null,
            currency: data.quote.currency,
            changePercent: data.quote.changePercent ?? null,
            loading: false,
            error: false,
          };
        }
        // A failed refresh keeps the last price it had.
        return { ...stock, loading: false, error: true };
      })
    );
    // Rate-limited quotes come back once the pause is over, not 5 minutes later.
    return results.some((r) => r.status === 429);
  }, [entities]);

  useEffect(() => {
    if (entities.length === 0) return;
    let retry: ReturnType<typeof setTimeout> | null = null;
    let stopped = false;
    const run = async () => {
      if (retry) clearTimeout(retry);
      retry = null;
      const limited = await fetchAll();
      if (limited && !stopped) retry = setTimeout(run, stockPauseRemaining() + 1_000);
    };
    void run();
    // Quotes are shared with the Companies list and kept for 2 minutes
    // (src/lib/stock-client.ts), so a remount on the next page reuses them.
    const interval = setInterval(run, 5 * 60 * 1000); // 5 minutes
    return () => {
      stopped = true;
      clearInterval(interval);
      if (retry) clearTimeout(retry);
    };
  }, [entities, fetchAll]);

  const priceText = ({ price, currency }: StockData) => (price === null ? "–" : formatPrice({ price, currency }));

  const formatChangePercent = (change: number | null) => {
    if (change === null) return "–";
    const sign = change >= 0 ? "+" : "";
    const arrow = change > 0 ? "▲" : change < 0 ? "▼" : "";
    return `${arrow}${sign}${change.toFixed(2)}%`;
  };

  return (
    <div
      data-tour="ticker"
      className={`hidden sm:flex items-center h-6 bg-ast-surface/60 border-b border-ast-border/40 font-mono overflow-hidden ${styles["ticker-bar"]}`}
    >
      <div
        className={`flex items-center h-full whitespace-nowrap ${
          scrollEnabled ? styles["animate-ticker-scroll"] : ""
        }`}
        style={{
          width: "max-content",
          // The reader's chosen speed (Settings > Display) overrides the CSS default.
          ...(loopSeconds !== null
            ? ({ "--ticker-scroll-duration": `${loopSeconds}s` } as CSSProperties)
            : {}),
        }}
      >
        {/* Render twice for seamless loop */}
        {[...stocks, ...stocks].map((stock, idx) => (
          <button
            key={`${stock.ticker}-${idx}`}
            type="button"
            title={`${stock.ticker} · ${stock.loading ? "loading" : priceText(stock)} · ${stock.loading ? "" : formatChangePercent(stock.changePercent)}`.trim()}
            className={`group inline-flex items-center h-full px-3 border-r border-ast-border/40 cursor-pointer transition-colors ${styles["ticker-item"]} focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ast-accent/50`}
            onClick={() => {
              const entity = entities[idx % entities.length];
              if (entity) openCompanyDrawer(entity.canonical_name);
            }}
          >
            <span className="flex items-center gap-1.5">
              <span className="text-ast-text font-bold text-[10px] tracking-tight group-hover:text-ast-accent transition-colors">
                {stock.ticker}
              </span>
              <span className="text-ast-muted text-[10px]">·</span>
              <span className="text-ast-text font-medium text-[10px]">
                {stock.loading ? "…" : priceText(stock)}
              </span>
              <span className="text-ast-muted text-[10px]">·</span>
              <span
                className={`font-medium text-[10px] ${
                  stock.error
                    ? "text-ast-muted"
                    : stock.changePercent && stock.changePercent >= 0
                    ? "text-ast-mint"
                    : stock.changePercent && stock.changePercent < 0
                    ? "text-ast-pink"
                    : "text-ast-muted"
                }`}
              >
                {stock.loading ? "…" : formatChangePercent(stock.changePercent)}
              </span>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

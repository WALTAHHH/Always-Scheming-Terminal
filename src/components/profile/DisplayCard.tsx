"use client";

/**
 * Display preferences for this browser. Today: how fast the stock ticker under
 * the header scrolls. Saved in localStorage like the theme, so it applies at
 * once, with no Save button, and the ticker at the top of this page shows it.
 */

import ProfileCard from "./ProfileCard";
import { useTickerSpeed } from "@/components/useTickerSpeed";
import { TICKER_SPEEDS } from "@/lib/ticker-speed";

const OPTION =
  "min-h-9 px-3 text-xs font-mono transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ast-accent";

export default function DisplayCard() {
  const [speed, setSpeed] = useTickerSpeed();

  return (
    <ProfileCard title="Display">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p id="ticker-speed-label" className="text-xs font-mono text-ast-text">
            Ticker speed
          </p>
          <p className="text-[11px] font-mono text-ast-muted">
            The stock ticker under the header. Saved in this browser. Shown on wider screens.
          </p>
        </div>
        <div
          role="radiogroup"
          aria-labelledby="ticker-speed-label"
          className="inline-flex rounded border border-ast-border overflow-hidden divide-x divide-ast-border"
          data-testid="ticker-speed"
        >
          {TICKER_SPEEDS.map((option) => {
            const checked = option.value === speed;
            return (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={checked}
                onClick={() => setSpeed(option.value)}
                className={`${OPTION} ${
                  checked
                    ? "bg-ast-accent/15 text-ast-accent"
                    : "text-ast-muted hover:text-ast-text hover:bg-ast-accent/5"
                }`}
              >
                {option.label}
              </button>
            );
          })}
        </div>
      </div>
    </ProfileCard>
  );
}

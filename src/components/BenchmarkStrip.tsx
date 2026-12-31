"use client";

import { useState } from "react";
import { chartPaths, DEFAULT_SERIES } from "@/lib/benchmarks";

export interface BenchmarkEntry {
  id: string;
  label: string;
  detail?: string;
  color: string;
  /** Change over the chosen range, in percent; null while loading or unknown. */
  change: number | null;
  /** Normalized to 100 at the start of the range; null while loading or unknown. */
  series: number[] | null;
  loading: boolean;
  /** Set on companies the reader added: always drawn, and tapping the card takes it off the chart. */
  onRemove?: () => void;
}

interface BenchmarkStripProps {
  rangeLabel: string;
  entries: BenchmarkEntry[];
  /** Range buttons, rendered at the right of the header. */
  rangeControls?: React.ReactNode;
  /** "strip": cards in a swipeable row above the chart (phones). "column": chart, then stacked cards (wide page). */
  layout?: "strip" | "column";
  /** Shown in the chart while it has no lines. */
  emptyHint?: string;
}

function Change({ value, loading }: { value: number | null; loading: boolean }) {
  if (value === null) {
    return <span className={`text-ast-muted ${loading ? "animate-pulse" : ""}`}>{loading ? "…" : "–"}</span>;
  }
  const up = value >= 0;
  return (
    <span className={up ? "text-ast-mint" : "text-ast-pink"}>
      {up ? "▲" : "▼"}
      {Math.abs(value).toFixed(1)}%
    </span>
  );
}

function describeChange(e: BenchmarkEntry): string {
  if (e.change === null) return e.loading ? "loading" : "no data";
  return `${e.change >= 0 ? "up" : "down"} ${Math.abs(e.change).toFixed(1)}%`;
}

/**
 * Benchmark cards (My list, S&P 500, Nasdaq 100, gaming ETFs) and one chart that
 * compares the picked ones, each rebased to 100 at the start of the range.
 * Tapping a card adds or removes its line. Companies the reader added from the
 * table come first; tapping one of those takes it off the chart.
 */
export function BenchmarkStrip({ rangeLabel, entries, rangeControls, layout = "strip", emptyHint = "Tap a card to draw its line." }: BenchmarkStripProps) {
  const [picked, setPicked] = useState<Set<string>>(() => new Set(DEFAULT_SERIES));
  const toggle = (id: string) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const isOn = (e: BenchmarkEntry) => !!e.onRemove || picked.has(e.id);
  const shown = entries.filter((e) => isOn(e) && e.series);
  const { points, baselineY } = chartPaths(shown.map((e) => e.series!));
  const anyLoading = entries.some((e) => isOn(e) && e.loading);

  const column = layout === "column";
  const cards = (
      <div
        className={
          column
            ? "px-3 pb-3 flex flex-col gap-1.5"
            : "px-3 pt-2 flex gap-1.5 overflow-x-auto [scrollbar-width:none] [&>*]:shrink-0"
        }
        role="group"
        aria-label="Lines on the chart"
      >
        {entries.map((e) => {
          const on = isOn(e);
          return (
            <button
              key={e.id}
              type="button"
              onClick={e.onRemove ?? (() => toggle(e.id))}
              aria-pressed={e.onRemove ? undefined : on}
              aria-label={`${e.label.replace("★ ", "")}${e.detail ? `, ${e.detail}` : ""}, ${describeChange(e)}${e.onRemove ? ". Remove from the chart" : ""}`}
              className={`${column ? "flex items-center justify-between gap-2" : "min-w-[84px]"} px-2 py-1.5 rounded border text-left transition-colors ${
                on ? "border-ast-border bg-ast-surface" : "border-ast-border/50 opacity-60 hover:opacity-100"
              }`}
              data-testid={`benchmark-${e.id}`}
            >
              <span className="flex items-center gap-1 min-w-0 text-[10px] uppercase tracking-wider text-ast-muted whitespace-nowrap">
                <span
                  className="inline-block w-2 h-0.5 rounded shrink-0"
                  style={{ backgroundColor: on ? e.color : "currentColor" }}
                  aria-hidden="true"
                />
                <span className="truncate">
                  {e.label}
                  {column && e.detail && <span className="normal-case tracking-normal"> · {e.detail}</span>}
                </span>
              </span>
              <span className="block text-sm font-mono whitespace-nowrap">
                <Change value={e.change} loading={e.loading} />
                {e.onRemove && (
                  <span className="ml-1.5 text-ast-muted" aria-hidden="true">
                    ×
                  </span>
                )}
              </span>
            </button>
          );
        })}
      </div>
  );
  const chart = (
      <div className="relative px-3 pt-2 pb-2.5">
        <svg
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          className={`w-full ${column ? "h-40" : "h-24"}`}
          role="img"
          aria-label={
            shown.length
              ? `Compare chart, rebased to 100: ${shown.map((e) => e.label).join(", ")}`
              : "Compare chart, no lines picked"
          }
          data-testid="compare-chart"
        >
          {baselineY !== null && (
            <line
              x1="0"
              x2="100"
              y1={baselineY}
              y2={baselineY}
              stroke="currentColor"
              className="text-ast-muted/40"
              strokeDasharray="2 2"
              vectorEffect="non-scaling-stroke"
            />
          )}
          {shown.map((e, i) => (
            <polyline
              key={e.id}
              points={points[i]}
              fill="none"
              stroke={e.color}
              strokeWidth={e.id === "mine" || e.onRemove ? 2 : 1.5}
              vectorEffect="non-scaling-stroke"
              data-series={e.id}
            />
          ))}
        </svg>
        {shown.length === 0 && (
          <p className="absolute inset-0 flex items-center justify-center text-[11px] text-ast-muted">
            {anyLoading ? "Loading…" : emptyHint}
          </p>
        )}
      </div>
  );

  return (
    <section className={column ? "" : "border-b border-ast-border"} aria-label="Benchmarks" data-testid="benchmarks">
      <div className="px-3 pt-2.5 flex items-center justify-between gap-2 text-[11px] text-ast-muted">
        <h3 className="uppercase tracking-wider">Benchmarks · {rangeLabel}</h3>
        {rangeControls}
      </div>

      {layout === "column" ? (
        <>
          {chart}
          {cards}
        </>
      ) : (
        <>
          {cards}
          {chart}
        </>
      )}
    </section>
  );
}

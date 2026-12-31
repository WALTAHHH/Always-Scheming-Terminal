"use client";

import type { EntityData } from "@/lib/entity-client";
import { formatMarketCap, type SortKey } from "@/lib/companies-list";
import { ChangeText, formatPrice, MiniSpark, type StockEntry } from "./company-cells";
import { COMPANY_COLORS, type ChartedCompany } from "@/lib/benchmarks";
import { isAscending, SortButton, type SortState } from "./SortButton";
import { openCompanyDrawer } from "./CompanyDrawer";

export interface CompanyTableRow {
  entity: EntityData;
  stock: StockEntry | undefined;
  change: number | null;
  day?: number | null;
  mentions: number;
  marketCapB: number | null;
}

interface CompanyTableProps extends SortState {
  rows: CompanyTableRow[];
  rangeLabel: string;
  /** S&P 500 change over the same range, for the "vs S&P" column. */
  spChange: number | null;
  watchedIds: Set<string> | null;
  onToggleWatch: (entity: EntityData) => void;
  /** Companies drawn on the compare chart. */
  charted: ChartedCompany[];
  onToggleChart: (entity: EntityData) => void;
}

function SortHeader({
  label,
  sortKey,
  align = "right",
  ...state
}: SortState & { label: string; sortKey: SortKey; align?: "left" | "right" }) {
  const on = state.sort === sortKey;
  return (
    <th
      scope="col"
      aria-sort={on ? (isAscending(sortKey, state.reversed) ? "ascending" : "descending") : "none"}
      className={`px-2 min-[1400px]:px-3 py-2 font-normal ${align === "right" ? "text-right" : "text-left"}`}
    >
      <SortButton label={label} sortKey={sortKey} {...state} />
    </th>
  );
}

/** The wide /companies table: one row per company, sortable by column. */
export function CompanyTable({ rows, rangeLabel, sort, reversed, onSort, spChange, watchedIds, onToggleWatch, charted, onToggleChart }: CompanyTableProps) {
  const chartFull = charted.length >= COMPANY_COLORS.length;
  const head = { sort, reversed, onSort };
  return (
    <table className="w-full text-xs" data-testid="company-table">
      <thead className="text-[10px] text-ast-muted border-b border-ast-border">
        <tr>
          {watchedIds && (
            <th scope="col" className="w-10">
              <span className="sr-only">In my list</span>
            </th>
          )}
          <SortHeader label="Company" sortKey="name" align="left" {...head} />
          <th scope="col" className="px-2 min-[1400px]:px-3 py-2 font-normal text-right uppercase tracking-wider">
            Price
          </th>
          <SortHeader label="1D" sortKey="day" {...head} />
          {rangeLabel !== "1D" && <SortHeader label={rangeLabel} sortKey="change" {...head} />}
          {/* Sorts the same as the range change (a constant apart), so it is not a separate sort. */}
          <th scope="col" className="px-2 min-[1400px]:px-3 py-2 font-normal text-right uppercase tracking-wider">
            vs S&amp;P {rangeLabel}
          </th>
          <SortHeader label="Cap (USD)" sortKey="mcap" {...head} />
          <SortHeader label="Mentions 7d" sortKey="mentions" {...head} />
          <th scope="col" className="px-2 min-[1400px]:px-3 py-2 font-normal text-left uppercase tracking-wider">
            {rangeLabel} trend
          </th>
          <th scope="col" className="pr-2 min-[1400px]:pr-3 py-2 font-normal text-center uppercase tracking-wider">
            Chart
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map(({ entity, stock: s, change, day, mentions, marketCapB }) => {
          const watched = !!watchedIds?.has(entity.id);
          const noQuote = !!(entity.ticker && s && !s.loading && !s.quote);
          const vsSp = change !== null && spChange !== null ? change - spChange : null;
          const loading = !!s?.loading;
          const line = charted.find((c) => c.id === entity.id);
          // Nothing to draw: private, or no price history for this range.
          const noLine = !entity.ticker || (!!s && !s.loading && s.history.length < 2);
          const chartTitle = line
            ? "Remove from the chart"
            : noLine
              ? "No price history to draw"
              : chartFull
                ? `The chart holds ${COMPANY_COLORS.length} companies. Remove one first.`
                : "Add to the chart";
          const dash = (v: number | null | undefined) =>
            loading ? (
              <span className="text-ast-muted animate-pulse">…</span>
            ) : (
              <ChangeText value={v ?? null} />
            );
          return (
            <tr
              key={entity.id}
              className={`border-b border-ast-border/60 last:border-b-0 hover:bg-ast-surface/60 ${noQuote ? "opacity-60" : ""}`}
              data-testid={noQuote ? "company-row-noquote" : "company-row"}
            >
              {watchedIds && (
                <td className="text-center">
                  <button
                    type="button"
                    onClick={() => onToggleWatch(entity)}
                    aria-pressed={watched}
                    aria-label={
                      watched ? `Remove ${entity.canonical_name} from my list` : `Add ${entity.canonical_name} to my list`
                    }
                    className={`w-8 h-8 ${watched ? "text-ast-gold" : "text-ast-border hover:text-ast-muted"}`}
                  >
                    ★
                  </button>
                </td>
              )}
              <td className="px-2 min-[1400px]:px-3 py-2 max-w-[18rem]">
                <button
                  type="button"
                  onClick={() => openCompanyDrawer(entity.canonical_name)}
                  className="text-left min-w-0 w-full"
                >
                  <span className="block text-sm font-semibold text-ast-text truncate hover:text-ast-accent">
                    {entity.canonical_name}
                  </span>
                  <span className="block text-[11px] text-ast-muted" data-testid="row-ticker">
                    {entity.ticker ?? "Private"}
                  </span>
                </button>
              </td>
              <td className="px-2 min-[1400px]:px-3 py-2 text-right text-sm text-ast-text whitespace-nowrap">
                {loading ? (
                  <span className="text-ast-muted animate-pulse">…</span>
                ) : s?.quote ? (
                  formatPrice(s.quote)
                ) : (
                  <span className="text-[11px] text-ast-muted">{entity.ticker ? "no quote" : "private"}</span>
                )}
              </td>
              <td className="px-2 min-[1400px]:px-3 py-2 text-right whitespace-nowrap">{dash(day)}</td>
              {rangeLabel !== "1D" && <td className="px-2 min-[1400px]:px-3 py-2 text-right whitespace-nowrap">{dash(change)}</td>}
              <td className="px-2 min-[1400px]:px-3 py-2 text-right whitespace-nowrap" data-testid="vs-sp">
                {dash(vsSp)}
              </td>
              <td className="px-2 min-[1400px]:px-3 py-2 text-right text-ast-muted whitespace-nowrap">{formatMarketCap(marketCapB)}</td>
              <td className="px-2 min-[1400px]:px-3 py-2 text-right text-ast-gold">{mentions > 0 ? mentions : ""}</td>
              <td className="px-2 min-[1400px]:px-3 py-2">
                <MiniSpark history={s?.history ?? []} up={(change ?? 0) >= 0} />
              </td>
              <td className="pr-2 min-[1400px]:pr-3 text-center">
                <button
                  type="button"
                  onClick={() => onToggleChart(entity)}
                  disabled={!line && (noLine || chartFull)}
                  aria-pressed={!!line}
                  aria-label={`Show ${entity.canonical_name} on the chart`}
                  title={chartTitle}
                  className={`w-7 h-7 rounded border text-sm leading-none transition-colors ${
                    line
                      ? "text-white"
                      : "border-ast-border text-ast-accent enabled:hover:border-ast-accent disabled:text-ast-muted disabled:opacity-40 disabled:cursor-not-allowed"
                  }`}
                  style={line ? { backgroundColor: line.color, borderColor: line.color } : undefined}
                >
                  <span aria-hidden="true">{line ? "✓" : "+"}</span>
                </button>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

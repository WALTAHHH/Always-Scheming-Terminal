"use client";

import type { EntityData } from "@/lib/entity-client";
import { formatMarketCap, type SortKey } from "@/lib/companies-list";
import { ChangeText, formatPrice, MiniSpark, type StockEntry } from "./company-cells";
import { openCompanyDrawer } from "./CompanyDrawer";

export interface CompanyTableRow {
  entity: EntityData;
  stock: StockEntry | undefined;
  change: number | null;
  day?: number | null;
  mentions: number;
  marketCapB: number | null;
}

interface CompanyTableProps {
  rows: CompanyTableRow[];
  rangeLabel: string;
  sort: SortKey;
  onSort: (key: SortKey) => void;
  /** S&P 500 change over the same range, for the "vs S&P" column. */
  spChange: number | null;
  watchedIds: Set<string> | null;
  onToggleWatch: (entity: EntityData) => void;
}

function SortHeader({
  label,
  sortKey,
  sort,
  onSort,
  align = "right",
}: {
  label: string;
  sortKey: SortKey;
  sort: SortKey;
  onSort: (key: SortKey) => void;
  align?: "left" | "right";
}) {
  const on = sort === sortKey;
  return (
    <th
      scope="col"
      aria-sort={on ? (sortKey === "name" ? "ascending" : "descending") : "none"}
      className={`px-3 py-2 font-normal ${align === "right" ? "text-right" : "text-left"}`}
    >
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        className={`uppercase tracking-wider ${on ? "text-ast-accent" : "hover:text-ast-text"}`}
      >
        {label}
        {on && <span aria-hidden="true">{sortKey === "name" ? " ↑" : " ↓"}</span>}
      </button>
    </th>
  );
}

/** The wide /companies table: one row per company, sortable by column. */
export function CompanyTable({ rows, rangeLabel, sort, onSort, spChange, watchedIds, onToggleWatch }: CompanyTableProps) {
  const head = { sort, onSort };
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
          <th scope="col" className="px-3 py-2 font-normal text-right uppercase tracking-wider">
            Price
          </th>
          <SortHeader label="1D" sortKey="day" {...head} />
          {rangeLabel !== "1D" && <SortHeader label={rangeLabel} sortKey="change" {...head} />}
          {/* Sorts the same as the range change (a constant apart), so it is not a separate sort. */}
          <th scope="col" className="px-3 py-2 font-normal text-right uppercase tracking-wider">
            vs S&amp;P {rangeLabel}
          </th>
          <SortHeader label="Cap (USD)" sortKey="mcap" {...head} />
          <SortHeader label="Mentions 7d" sortKey="mentions" {...head} />
          <th scope="col" className="px-3 py-2 font-normal text-left uppercase tracking-wider">
            {rangeLabel} trend
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map(({ entity, stock: s, change, day, mentions, marketCapB }) => {
          const watched = !!watchedIds?.has(entity.id);
          const noQuote = !!(entity.ticker && s && !s.loading && !s.quote);
          const vsSp = change !== null && spChange !== null ? change - spChange : null;
          const loading = !!s?.loading;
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
              <td className="px-3 py-2 max-w-[18rem]">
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
              <td className="px-3 py-2 text-right text-sm text-ast-text whitespace-nowrap">
                {loading ? (
                  <span className="text-ast-muted animate-pulse">…</span>
                ) : s?.quote ? (
                  formatPrice(s.quote)
                ) : (
                  <span className="text-[11px] text-ast-muted">{entity.ticker ? "no quote" : "private"}</span>
                )}
              </td>
              <td className="px-3 py-2 text-right whitespace-nowrap">{dash(day)}</td>
              {rangeLabel !== "1D" && <td className="px-3 py-2 text-right whitespace-nowrap">{dash(change)}</td>}
              <td className="px-3 py-2 text-right whitespace-nowrap" data-testid="vs-sp">
                {dash(vsSp)}
              </td>
              <td className="px-3 py-2 text-right text-ast-muted whitespace-nowrap">{formatMarketCap(marketCapB)}</td>
              <td className="px-3 py-2 text-right text-ast-gold">{mentions > 0 ? mentions : ""}</td>
              <td className="px-3 py-2">
                <MiniSpark history={s?.history ?? []} up={(change ?? 0) >= 0} />
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/**
 * Pure helpers for the Companies list (Markets tray / Companies tab): which
 * lists exist, which companies each one holds, how a row's change is computed,
 * and how rows sort. Kept free of React so they can be unit tested.
 */

import type { EntityData } from "./entity-client";
import type { FeedItem } from "./database.types";

export type ChartRange = "1d" | "1w" | "1mo" | "3mo" | "6mo" | "1y";

export interface Quote {
  price: number;
  change: number;
  changePercent: number;
  currency: string;
  marketCap: number;
}

export interface HistoryPoint {
  date: string;
  close: number;
}

export type ListId = "mine" | "all" | `segment:${string}`;

export interface CompanyListOption {
  id: ListId;
  label: string;
  count: number;
}

export type SortKey = "change" | "day" | "mentions" | "mcap" | "name";

export const SORT_LABELS: Record<SortKey, string> = {
  name: "Name",
  change: "Change",
  day: "Day change",
  mentions: "Mentions",
  mcap: "Market cap",
};

/** Short chip labels for the seeded segments; unknown segments show as stored. */
const SEGMENT_LABELS: Record<string, string> = {
  "Major Western Publishers": "Western",
  "Major Asian Publishers": "Asian",
  "Platform Holders & Big Tech": "Platforms",
  "Mobile-First / F2P": "Mobile",
  "Mid-Market / European Publishers": "European / mid",
  "PC/Console Studios & Indies": "Studios",
  "Infrastructure / Middleware": "Infra",
  "Investment / Holding": "Holding cos",
};

export function segmentLabel(segment: string): string {
  return SEGMENT_LABELS[segment] ?? segment;
}

/** Public companies with a ticker, the only ones the price list can show. */
export function publicCompanies(entities: EntityData[]): EntityData[] {
  return entities.filter((e) => e.is_public && !!e.ticker && e.entity_type === "company");
}

/**
 * The list chips, in order: My list (when signed in), All, then one per
 * segment that holds at least two public companies, largest first.
 */
export function buildListOptions(
  entities: EntityData[],
  watchedIds: Set<string> | null
): CompanyListOption[] {
  const pub = publicCompanies(entities);
  const options: CompanyListOption[] = [];
  if (watchedIds) {
    options.push({ id: "mine", label: "★ My list", count: companiesInList("mine", entities, watchedIds).length });
  }
  options.push({ id: "all", label: "All", count: pub.length });
  const bySegment = new Map<string, number>();
  for (const e of pub) {
    if (e.segment) bySegment.set(e.segment, (bySegment.get(e.segment) ?? 0) + 1);
  }
  [...bySegment.entries()]
    .filter(([, n]) => n >= 2)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .forEach(([segment, n]) =>
      options.push({ id: `segment:${segment}`, label: segmentLabel(segment), count: n })
    );
  return options;
}

/**
 * Companies in a list. My list keeps every watched company, private ones
 * included (they show without a price); the others hold public companies only.
 */
export function companiesInList(
  list: ListId,
  entities: EntityData[],
  watchedIds: Set<string> | null
): EntityData[] {
  if (list === "mine") {
    if (!watchedIds) return [];
    // Companies only: a watched game or person has no place in a price list.
    return entities.filter((e) => watchedIds.has(e.id) && e.entity_type === "company");
  }
  const pub = publicCompanies(entities);
  if (list === "all") return pub;
  const segment = list.slice("segment:".length);
  return pub.filter((e) => e.segment === segment);
}

/** Opening list: My list when it has companies, otherwise All. */
export function defaultList(watchedIds: Set<string> | null): ListId {
  return watchedIds && watchedIds.size > 0 ? "mine" : "all";
}

/**
 * Percent change over the selected range. 1D uses the quote's own day change;
 * longer ranges compare the first and last close in the history.
 */
export function rangeChangePercent(
  range: string,
  quote: Quote | null | undefined,
  history: HistoryPoint[] | null | undefined
): number | null {
  if (range === "1d") return quote ? quote.changePercent : null;
  const points = (history ?? []).filter((p) => Number.isFinite(p.close) && p.close > 0);
  if (points.length < 2) return null;
  const first = points[0].close;
  const last = points[points.length - 1].close;
  return ((last - first) / first) * 100;
}

/** Lowercased names a company is tagged by in the feed: canonical name and aliases. */
export function companyNameKeys(entity: EntityData): string[] {
  const keys = new Set<string>([entity.canonical_name.toLowerCase()]);
  for (const a of entity.entity_aliases ?? []) {
    if (a.alias) keys.add(a.alias.toLowerCase());
  }
  if (entity.ticker) keys.add(entity.ticker.toLowerCase());
  return [...keys];
}

/** Stories in the loaded feed from the last `days` days that tag each company. */
export function mentionCounts(
  items: FeedItem[],
  entities: EntityData[],
  now: number = Date.now(),
  days = 7
): Map<string, number> {
  const since = now - days * 86_400_000;
  const byKey = new Map<string, string>();
  for (const e of entities) for (const k of companyNameKeys(e)) byKey.set(k, e.id);
  const counts = new Map<string, number>();
  for (const item of items) {
    const at = item.published_at || item.ingested_at;
    if (!at || new Date(at).getTime() < since) continue;
    const tags = (item.tags as Record<string, string[]> | null) ?? {};
    const seen = new Set<string>();
    for (const name of tags.company ?? []) {
      const id = byKey.get(name.toLowerCase());
      if (id && !seen.has(id)) {
        seen.add(id);
        counts.set(id, (counts.get(id) ?? 0) + 1);
      }
    }
  }
  return counts;
}

export interface SortableRow {
  entity: EntityData;
  change: number | null;
  /** Today's change, from the quote; only the table sorts by it. */
  day?: number | null;
  mentions: number;
  marketCapB: number | null;
}

/**
 * Sort rows by the chosen key, biggest first (names A to Z), or the other way
 * round when `reversed`. Rows with no value for the key (no quote yet,
 * private) go last either way.
 */
export function sortRows<T extends SortableRow>(rows: T[], key: SortKey, reversed = false): T[] {
  const value = (r: T): number | null =>
    key === "change"
      ? r.change
      : key === "day"
        ? (r.day ?? null)
        : key === "mentions"
          ? r.mentions
          : key === "mcap"
            ? r.marketCapB
            : null;
  const flip = reversed ? -1 : 1;
  return [...rows].sort((a, b) => {
    if (key === "name") return flip * a.entity.canonical_name.localeCompare(b.entity.canonical_name);
    const va = value(a);
    const vb = value(b);
    if (va === null && vb === null) return a.entity.canonical_name.localeCompare(b.entity.canonical_name);
    if (va === null) return 1;
    if (vb === null) return -1;
    return flip * (vb - va) || a.entity.canonical_name.localeCompare(b.entity.canonical_name);
  });
}

/** Run async tasks with at most `limit` in flight, so 45 quotes don't hit the rate limit at once. */
export async function mapLimited<T, R>(
  inputs: T[],
  limit: number,
  fn: (input: T) => Promise<R>
): Promise<R[]> {
  const results: R[] = new Array(inputs.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, inputs.length) }, async () => {
    while (next < inputs.length) {
      const i = next++;
      results[i] = await fn(inputs[i]);
    }
  });
  await Promise.all(workers);
  return results;
}

/** Market cap in billions as "31B", "1.5B" or "1.2T"; a dash when unknown. */
export function formatMarketCap(billions: number | null | undefined): string {
  if (billions === null || billions === undefined || !Number.isFinite(billions) || billions <= 0) return "–";
  if (billions >= 1000) return `${(billions / 1000).toFixed(1)}T`;
  if (billions >= 10) return `${Math.round(billions)}B`;
  return `${billions.toFixed(1)}B`;
}

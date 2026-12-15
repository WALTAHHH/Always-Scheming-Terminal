/**
 * The feed's Watchlist view: narrow the feed to items tagged with a company
 * the user follows, and say how many are new since the last look.
 */
import type { FeedItem } from "./database.types";
import type { WatchlistEntry } from "./watchlist";

/** localStorage: "1" while the feed's Watchlist view is on. */
export const WATCHLIST_VIEW_KEY = "ast.feed-watchlist-view";
/** localStorage: ISO time the Watchlist view was last opened. */
export const WATCHLIST_LAST_SEEN_KEY = "ast.watchlist-last-seen";

/** Lowercased canonical names and tickers of the watched companies. */
export function watchedNameSet(entries: WatchlistEntry[]): Set<string> {
  const names = new Set<string>();
  for (const entry of entries) {
    const name = entry?.entity?.canonical_name;
    const ticker = entry?.entity?.ticker;
    if (name) names.add(name.toLowerCase());
    if (ticker) names.add(ticker.toLowerCase());
  }
  return names;
}

/**
 * True when one of the item's company tags is a watched company, either by
 * the tag itself or by the canonical name its alias resolves to.
 * aliasMap: alias (lowercase) → canonical_name.
 */
export function itemMatchesWatchlist(
  item: FeedItem,
  watched: Set<string>,
  aliasMap?: Map<string, string>
): boolean {
  if (watched.size === 0) return false;
  const tags = (item.tags as Record<string, unknown>) || {};
  const companies = Array.isArray(tags.company) ? (tags.company as unknown[]) : [];
  for (const raw of companies) {
    if (typeof raw !== "string") continue;
    const lower = raw.toLowerCase();
    if (watched.has(lower)) return true;
    const canonical = aliasMap?.get(lower);
    if (canonical && watched.has(canonical.toLowerCase())) return true;
  }
  return false;
}

/** Items published after `since` (ISO). Items with no date never count. */
export function countNewSince(items: FeedItem[], since: string | null): number {
  if (!since) return 0;
  const cutoff = Date.parse(since);
  if (Number.isNaN(cutoff)) return 0;
  return items.filter((item) => {
    const t = Date.parse(item.published_at || item.ingested_at || "");
    return !Number.isNaN(t) && t > cutoff;
  }).length;
}

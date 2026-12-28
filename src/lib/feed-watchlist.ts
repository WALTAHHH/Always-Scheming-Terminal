/**
 * The feed's Watchlist view: narrow the feed to items tagged with a company
 * the user follows, and say how many are new since the last look.
 */
import type { FeedItem } from "./database.types";
import type { WatchlistEntry } from "./watchlist";

/** localStorage: "1" while the feed's Watchlist view is on. */
export const WATCHLIST_VIEW_KEY = "ast.feed-watchlist-view";
/** localStorage: ISO time of the last visit that opened the Watchlist view. */
export const WATCHLIST_LAST_SEEN_KEY = "ast.watchlist-last-seen";
/** sessionStorage: the previous visit's time, fixed for this visit ("" = none). */
export const WATCHLIST_PREVIOUS_LOOK_KEY = "ast.watchlist-previous-look";

/**
 * The time of the previous visit, decided once per browser session.
 *
 * The page can mount the feed more than once per load (desktop first, then the
 * phone layout; StrictMode in dev), so reading and advancing the stored time
 * on every mount would make the second mount see "just now" and report nothing
 * new. The first call in a session moves the stored time into sessionStorage
 * and advances it; every later call returns the same value.
 */
export function previousWatchlistLook(now: Date = new Date()): string | null {
  try {
    let prev = sessionStorage.getItem(WATCHLIST_PREVIOUS_LOOK_KEY);
    if (prev === null) {
      prev = localStorage.getItem(WATCHLIST_LAST_SEEN_KEY) ?? "";
      sessionStorage.setItem(WATCHLIST_PREVIOUS_LOOK_KEY, prev);
      localStorage.setItem(WATCHLIST_LAST_SEEN_KEY, now.toISOString());
    }
    return prev || null;
  } catch {
    return null;
  }
}

export type WatchlistLoad =
  | { status: "ok"; names: Set<string> }
  | { status: "signed-out" }
  | { status: "error" };

/** Fetch the watchlist, keeping a signed-out answer apart from an empty list. */
export async function loadWatchedNames(): Promise<WatchlistLoad> {
  try {
    const res = await fetch("/api/v1/watchlist", { cache: "no-store" });
    if (res.status === 401) return { status: "signed-out" };
    if (!res.ok) return { status: "error" };
    const json = (await res.json()) as { data?: WatchlistEntry[] };
    return { status: "ok", names: watchedNameSet(json.data ?? []) };
  } catch {
    return { status: "error" };
  }
}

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

/**
 * Items that reached the feed after `since` (ISO). Uses ingested_at, because
 * ingest runs twice a day and a story published before the last look can
 * still arrive after it. Falls back to published_at; no date never counts.
 */
export function countNewSince(items: FeedItem[], since: string | null): number {
  if (!since) return 0;
  const cutoff = Date.parse(since);
  if (Number.isNaN(cutoff)) return 0;
  return items.filter((item) => {
    const t = Date.parse(item.ingested_at || item.published_at || "");
    return !Number.isNaN(t) && t > cutoff;
  }).length;
}

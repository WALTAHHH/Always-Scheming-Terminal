import { extractWords, jaccard } from "./cluster";

/**
 * Origin clusters (Field Notes card C9).
 *
 * Several feeds often run the same story. Each item that repeats an earlier
 * story points at that story's first item through content.origin_cluster_id,
 * so an agent can count independent origins instead of echoes. The first item
 * of a story keeps null: its origin is itself.
 *
 * The match rule is the one the signals feed already uses to merge reports
 * (src/lib/cluster.ts): title word overlap (Jaccard, stop words dropped,
 * company aliases folded) of at least ORIGIN_THRESHOLD, against the story's
 * first item, published at most 72 hours before.
 */

export const ORIGIN_THRESHOLD = 0.3;
export const ORIGIN_WINDOW_MS = 72 * 60 * 60 * 1000;
/** How far back each daily run reassigns. The first run is the backfill. */
export const ORIGIN_RECHECK_DAYS = 30;
/** Keeps each update's id list well inside a URL. */
export const MAX_IDS_PER_UPDATE = 100;

export interface OriginItem {
  id: string;
  title: string;
  published_at: string | null;
  origin_cluster_id: string | null;
}

/**
 * Returns the origin for every item whose publish time is at or after
 * `reassignFrom`: the id of the earlier story it repeats, or null when it is
 * an origin itself. Items before `reassignFrom` are context: their stored
 * origin is kept, and those that are origins can still be matched.
 * Items with no publish date are left out.
 */
export function assignOrigins(items: OriginItem[], reassignFrom: number): Map<string, string | null> {
  const dated = items
    .filter((i) => i.published_at && !Number.isNaN(Date.parse(i.published_at)))
    .map((i) => ({ ...i, time: Date.parse(i.published_at!), words: extractWords(i.title) }))
    // Oldest first; ties broken by id so a run gives the same answer twice.
    .sort((a, b) => a.time - b.time || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  const result = new Map<string, string | null>();
  // Story origins seen so far, oldest first.
  const origins: typeof dated = [];

  for (const item of dated) {
    if (item.time < reassignFrom) {
      if (!item.origin_cluster_id) origins.push(item);
      continue;
    }
    let best: (typeof dated)[number] | null = null;
    let bestSim = 0;
    for (let k = origins.length - 1; k >= 0; k--) {
      const origin = origins[k];
      if (item.time - origin.time > ORIGIN_WINDOW_MS) break;
      if (origin.words.size === 0) continue;
      const sim = jaccard(item.words, origin.words);
      if (sim >= ORIGIN_THRESHOLD && sim > bestSim) {
        best = origin;
        bestSim = sim;
      }
    }
    if (best) {
      result.set(item.id, best.id);
    } else {
      result.set(item.id, null);
      origins.push(item);
    }
  }
  return result;
}

/**
 * The writes needed to move stored origins to the assigned ones, grouped by
 * new value so each group is one update. `null` groups items to clear.
 */
export function originUpdates(
  items: OriginItem[],
  assigned: Map<string, string | null>
): Array<{ origin: string | null; ids: string[] }> {
  const stored = new Map(items.map((i) => [i.id, i.origin_cluster_id]));
  const groups = new Map<string | null, string[]>();
  for (const [id, origin] of assigned) {
    if ((stored.get(id) ?? null) === origin) continue;
    const ids = groups.get(origin) ?? [];
    ids.push(id);
    groups.set(origin, ids);
  }
  const out: Array<{ origin: string | null; ids: string[] }> = [];
  for (const [origin, ids] of groups) {
    for (let i = 0; i < ids.length; i += MAX_IDS_PER_UPDATE) {
      out.push({ origin, ids: ids.slice(i, i + MAX_IDS_PER_UPDATE) });
    }
  }
  return out;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;

const PAGE = 1000;
const UPDATE_BATCH = 10;

export interface OriginRunResult {
  items: number;
  repeats: number;
  updated: number;
  /** Groups not written because the deadline passed; the next run does them. */
  skipped: number;
}

/**
 * Reassigns origins for the last ORIGIN_RECHECK_DAYS days. Only rows whose
 * origin changed are written, so after the first run it writes a few a day.
 */
export async function updateOriginClusters(
  supabase: Db,
  opts: { now?: number; deadline?: number } = {}
): Promise<OriginRunResult> {
  const now = opts.now ?? Date.now();
  const reassignFrom = now - ORIGIN_RECHECK_DAYS * 24 * 60 * 60 * 1000;
  const loadFrom = new Date(reassignFrom - ORIGIN_WINDOW_MS).toISOString();

  const items: OriginItem[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from("content")
      .select("id, title, published_at, origin_cluster_id")
      .gte("published_at", loadFrom)
      .order("published_at", { ascending: true })
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw new Error(`load items: ${error.message}`);
    items.push(...((data ?? []) as OriginItem[]));
    if (!data || data.length < PAGE) break;
  }

  const assigned = assignOrigins(items, reassignFrom);
  const updates = originUpdates(items, assigned);
  const result: OriginRunResult = {
    items: assigned.size,
    repeats: [...assigned.values()].filter((v) => v !== null).length,
    updated: 0,
    skipped: 0,
  };

  // Clear stale links before setting new ones, so no row points at an item
  // that is about to become a repeat itself.
  updates.sort((a, b) => (a.origin === null ? -1 : 0) - (b.origin === null ? -1 : 0));
  for (let i = 0; i < updates.length; i += UPDATE_BATCH) {
    if (opts.deadline && Date.now() > opts.deadline) {
      result.skipped = updates.length - i;
      break;
    }
    const batch = updates.slice(i, i + UPDATE_BATCH);
    const outcomes = await Promise.all(
      batch.map(({ origin, ids }) =>
        supabase.from("content").update({ origin_cluster_id: origin }).in("id", ids)
      )
    );
    outcomes.forEach((o: { error: { message: string } | null }, k: number) => {
      if (o.error) throw new Error(`update origins: ${o.error.message}`);
      result.updated += batch[k].ids.length;
    });
  }
  return result;
}

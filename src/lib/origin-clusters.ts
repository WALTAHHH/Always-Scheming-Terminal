import { extractWords, jaccard } from "./cluster";

/**
 * Origin clusters (Field Notes card C9).
 *
 * Several feeds often run the same story. Each item that repeats an earlier
 * story points at that story's first item through content.origin_cluster_id,
 * so an agent can count independent origins instead of echoes. The first item
 * of a story keeps null: its origin is itself.
 *
 * Two items are the same story when their stored embeddings (title and body)
 * are close enough, so reports with differently worded headlines still match.
 * An item is compared with the story's first item, published at most 72 hours
 * before. When either item has no embedding, title word overlap decides, as in
 * src/lib/cluster.ts. Stories whose items are alike on average are then joined,
 * because two early reports of one story can each collect their own repeats.
 * Decisions 021 and 022 have the numbers behind the thresholds.
 */

/** Cosine similarity at which items from two sources are the same story. */
export const ORIGIN_SIMILARITY = 0.8;
/**
 * One source rarely reports a story twice, but often runs near-identical
 * series (guides, "Part 1" and "Part 2"), so its own items must be closer.
 */
export const ORIGIN_SIMILARITY_SAME_SOURCE = 0.96;
/**
 * Average similarity between the items of two stories at which they are one
 * story. A pair from one source counts for less, by the gap between this and
 * ORIGIN_SIMILARITY_SAME_SOURCE, so that series stay apart.
 */
export const STORY_JOIN_SIMILARITY = 0.785;
/** Title word overlap (Jaccard) used when an embedding is missing. */
export const ORIGIN_THRESHOLD = 0.3;
export const ORIGIN_WINDOW_MS = 72 * 60 * 60 * 1000;
/**
 * How far back each daily run reassigns; older items keep what they have.
 * Kept short because every item compared needs its embedding (about 20 KB).
 */
export const ORIGIN_RECHECK_DAYS = 7;
/** Keeps each update's id list well inside a URL. */
export const MAX_IDS_PER_UPDATE = 100;

export interface OriginItem {
  id: string;
  title: string;
  published_at: string | null;
  origin_cluster_id: string | null;
  source_id?: string | null;
  /** Unit-length embedding (see parseEmbedding); absent when none is stored. */
  embedding?: Float32Array | null;
}

/**
 * Reads a pgvector value ("[0.1,0.2]") and scales it to unit length, so the
 * dot product of two is their cosine similarity. Null when it can't be read.
 */
export function parseEmbedding(value: unknown): Float32Array | null {
  let numbers: unknown = value;
  if (typeof value === "string") {
    try {
      numbers = JSON.parse(value);
    } catch {
      return null;
    }
  }
  if (!Array.isArray(numbers) || numbers.length === 0) return null;
  const v = Float32Array.from(numbers as number[]);
  const norm = Math.sqrt(v.reduce((sum, x) => sum + x * x, 0));
  if (!Number.isFinite(norm) || norm === 0) return null;
  return v.map((x) => x / norm);
}

type DatedItem = OriginItem & { time: number; words: Set<string> };

/** Cosine similarity of two items, or null when either has no embedding. */
export function similarity(
  a: Pick<OriginItem, "embedding">,
  b: Pick<OriginItem, "embedding">
): number | null {
  if (!a.embedding || !b.embedding || a.embedding.length !== b.embedding.length) return null;
  let sim = 0;
  for (let i = 0; i < a.embedding.length; i++) sim += a.embedding[i] * b.embedding[i];
  return sim;
}

const sameSource = (a: OriginItem, b: OriginItem) => a.source_id != null && a.source_id === b.source_id;

/** How alike two items are when they are the same story, otherwise null. */
function storyMatch(a: DatedItem, b: DatedItem): number | null {
  const cosine = similarity(a, b);
  if (cosine !== null) {
    return cosine >= (sameSource(a, b) ? ORIGIN_SIMILARITY_SAME_SOURCE : ORIGIN_SIMILARITY) ? cosine : null;
  }
  const sim = jaccard(a.words, b.words);
  return sim >= ORIGIN_THRESHOLD ? sim : null;
}

interface Story {
  /** Oldest first, so the first item is the story's origin. */
  items: DatedItem[];
  /** Holds an item from before the recheck window, whose origin must stay. */
  fixed: boolean;
}

/** Average similarity between the items of two stories, or null when unknown. */
function storySimilarity(a: Story, b: Story): number | null {
  const last = Math.max(a.items[a.items.length - 1].time, b.items[b.items.length - 1].time);
  if (last - Math.min(a.items[0].time, b.items[0].time) > ORIGIN_WINDOW_MS) return null;
  let sum = 0;
  let pairs = 0;
  for (const x of a.items) {
    for (const y of b.items) {
      const sim = similarity(x, y);
      if (sim === null) continue;
      sum += sameSource(x, y) ? sim - (ORIGIN_SIMILARITY_SAME_SOURCE - STORY_JOIN_SIMILARITY) : sim;
      pairs++;
    }
  }
  return pairs ? sum / pairs : null;
}

/**
 * Joins the two most alike stories until no two are alike enough. Changes
 * `stories` in place. Two fixed stories are never joined.
 */
function joinStories(stories: Story[]): void {
  type Pair = { a: Story; b: Story; sim: number };
  const compare = (a: Story, b: Story): Pair[] => {
    if (a.fixed && b.fixed) return [];
    const sim = storySimilarity(a, b);
    return sim !== null && sim >= STORY_JOIN_SIMILARITY ? [{ a, b, sim }] : [];
  };
  let pairs = stories.flatMap((a, i) => stories.slice(i + 1).flatMap((b) => compare(a, b)));
  while (pairs.length) {
    const { a, b } = pairs.reduce((top, p) => (p.sim > top.sim ? p : top));
    const joined: Story = {
      items: [...a.items, ...b.items].sort(byTime),
      fixed: a.fixed || b.fixed,
    };
    const rest = stories.filter((s) => s !== a && s !== b);
    pairs = pairs.filter((p) => p.a !== a && p.a !== b && p.b !== a && p.b !== b);
    pairs.push(...rest.flatMap((s) => compare(joined, s)));
    stories.splice(0, stories.length, ...rest, joined);
  }
}

/** Oldest first; ties broken by id so a run gives the same answer twice. */
const byTime = (a: DatedItem, b: DatedItem) => a.time - b.time || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * Returns the origin for every item whose publish time is at or after
 * `reassignFrom`: the id of the earlier story it repeats, or null when it is
 * an origin itself. Items before `reassignFrom` are context: their stored
 * origin is kept, and those that are origins can still be matched.
 * Items with no publish date are left out.
 */
export function assignOrigins(items: OriginItem[], reassignFrom: number): Map<string, string | null> {
  const dated: DatedItem[] = items
    .filter((i) => i.published_at && !Number.isNaN(Date.parse(i.published_at)))
    .map((i) => ({ ...i, time: Date.parse(i.published_at!), words: extractWords(i.title) }))
    .sort(byTime);

  // Stories seen so far, in the order of their first items.
  const stories: Story[] = [];
  const byOrigin = new Map<string, Story>();

  for (const item of dated) {
    const fixed = item.time < reassignFrom;
    let best: Story | null = null;
    if (fixed) {
      if (item.origin_cluster_id) {
        // An origin that was not loaded is too old for a new item to match.
        byOrigin.get(item.origin_cluster_id)?.items.push(item);
        continue;
      }
    } else {
      let bestSim = 0;
      for (let k = stories.length - 1; k >= 0; k--) {
        const origin = stories[k].items[0];
        if (item.time - origin.time > ORIGIN_WINDOW_MS) break;
        const sim = storyMatch(item, origin);
        if (sim !== null && sim > bestSim) {
          best = stories[k];
          bestSim = sim;
        }
      }
    }
    if (best) {
      best.items.push(item);
    } else {
      const story: Story = { items: [item], fixed };
      stories.push(story);
      byOrigin.set(item.id, story);
    }
  }

  joinStories(stories);

  const result = new Map<string, string | null>();
  for (const { items: reports } of stories) {
    for (const item of reports) {
      if (item.time >= reassignFrom) result.set(item.id, item === reports[0] ? null : reports[0].id);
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
/** Embeddings are read by id, this many per request, a few requests at once. */
const EMBEDDING_CHUNK = 100;
const EMBEDDING_PARALLEL = 4;

/** Fills in `embedding` on each item that has one stored. */
async function loadEmbeddings(supabase: Db, items: OriginItem[]): Promise<void> {
  const byId = new Map(items.map((i) => [i.id, i]));
  const ids = [...byId.keys()];
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += EMBEDDING_CHUNK) chunks.push(ids.slice(i, i + EMBEDDING_CHUNK));
  for (let i = 0; i < chunks.length; i += EMBEDDING_PARALLEL) {
    await Promise.all(
      chunks.slice(i, i + EMBEDDING_PARALLEL).map(async (chunk) => {
        const { data, error } = await supabase.from("content").select("id, embedding").in("id", chunk);
        // Falling back to titles here would undo links that embeddings made.
        if (error) throw new Error(`load embeddings: ${error.message}`);
        for (const row of (data ?? []) as Array<{ id: string; embedding: unknown }>) {
          byId.get(row.id)!.embedding = parseEmbedding(row.embedding);
        }
      })
    );
  }
}

export interface OriginRunResult {
  items: number;
  repeats: number;
  updated: number;
  /** Groups not written because the deadline passed; the next run does them. */
  skipped: number;
}

/**
 * Reassigns origins for the last ORIGIN_RECHECK_DAYS days. Only rows whose
 * origin changed are written, so each run writes a few.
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
      .select("id, title, published_at, origin_cluster_id, source_id")
      .gte("published_at", loadFrom)
      .order("published_at", { ascending: true })
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw new Error(`load items: ${error.message}`);
    items.push(...((data ?? []) as OriginItem[]));
    if (!data || data.length < PAGE) break;
  }

  await loadEmbeddings(supabase, items);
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

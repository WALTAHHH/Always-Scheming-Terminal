import { extractWords, jaccard } from "./cluster";
import { ORIGIN_THRESHOLD, STORY_JOIN_SIMILARITY, parseEmbedding, similarity } from "./origin-clusters";

/**
 * Tells a repeat report from a different story, for the daily signal
 * extraction (/api/admin/extract-signals). Decision 039.
 *
 * A signal of the same type about the same company in the last 7 days makes an
 * item a repeat only when both report the same story. Two lawsuits against one
 * company are two signals.
 */

export const DEDUP_DAYS = 7;

/**
 * Types where one signal per company in 7 days is still enough: a company
 * reports results once a quarter, and launches are frequent and rarely matter
 * to an investor one by one.
 */
const ONE_PER_COMPANY = new Set(["earnings", "product_launch"]);

const TYPE_BY_CATEGORY: Record<string, string> = {
  fundraising: "fundraising",
  "m-and-a": "acquisition",
  layoffs: "layoffs",
};

/**
 * Types an item's categories point to, checked before the item is scored to
 * save a model call. `earnings` is left out: a layoff story that mentions a
 * loss is tagged earnings too, and one earnings signal would hide it.
 */
export function likelySignalTypes(categories: string[]): string[] {
  return [...new Set(categories.flatMap((c) => TYPE_BY_CATEGORY[c] ?? []))];
}

export interface DedupItem {
  id: string;
  /** Raw company tag values. */
  companies: string[];
  /** Entities those tags resolved to. */
  entityIds: string[];
}

interface StoryRow {
  id: string;
  title: string;
  origin_cluster_id: string | null;
  embedding: unknown;
}

/** Whether two stored items report the same story. */
export function isSameStory(a: StoryRow, b: StoryRow): boolean {
  // Ingest links repeats to a story's first report (null: the item is first).
  if ((a.origin_cluster_id ?? a.id) === (b.origin_cluster_id ?? b.id)) return true;
  // It only links reports within 72 hours, and nearly identical ones within a
  // source. Here the company and type already match, so closeness is enough.
  const cosine = similarity(
    { embedding: parseEmbedding(a.embedding) },
    { embedding: parseEmbedding(b.embedding) }
  );
  if (cosine !== null) return cosine >= STORY_JOIN_SIMILARITY;
  return jaccard(extractWords(a.title), extractWords(b.title)) >= ORIGIN_THRESHOLD;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;

/**
 * True when a recent signal of this type already covers the item. A failed
 * lookup is logged and counts as not covered, so a story is never lost to it.
 */
export async function isRepeatSignal(
  supabase: Db,
  item: DedupItem,
  signalType: string,
  now: number = Date.now()
): Promise<boolean> {
  if (item.companies.length === 0) return false;
  const since = new Date(now - DEDUP_DAYS * 24 * 60 * 60 * 1000).toISOString();

  const { data: recent, error } = await supabase
    .from("signals")
    .select("content_id")
    .eq("signal_type", signalType)
    .gte("created_at", since);
  if (error) {
    console.error("[signal-dedup] recent signals lookup failed:", error);
    return false;
  }
  const signalItemIds = [...new Set(((recent ?? []) as { content_id: string }[]).map((s) => s.content_id))];
  if (signalItemIds.length === 0) return false;
  // Already signalled, but not marked as processed.
  if (signalItemIds.includes(item.id)) return true;

  const { data: tags, error: tagsError } = await supabase
    .from("content_tags")
    .select("value, content_id, entity_id")
    .in("content_id", signalItemIds)
    .eq("dimension", "company");
  if (tagsError) {
    console.error("[signal-dedup] company tags lookup failed:", tagsError);
    return false;
  }

  const keys = new Set([
    ...item.entityIds.map((id) => `eid:${id}`),
    ...item.companies.map((c) => `name:${c.toLowerCase()}`),
  ]);
  const sharing = new Set<string>();
  for (const t of (tags ?? []) as { value: string; content_id: string; entity_id: string | null }[]) {
    if (keys.has(t.entity_id ? `eid:${t.entity_id}` : `name:${t.value.toLowerCase()}`)) sharing.add(t.content_id);
  }
  if (sharing.size === 0) return false;
  if (ONE_PER_COMPANY.has(signalType)) return true;

  const { data: rows, error: rowsError } = await supabase
    .from("content")
    .select("id, title, origin_cluster_id, embedding")
    .in("id", [item.id, ...sharing]);
  if (rowsError) {
    console.error("[signal-dedup] story lookup failed:", rowsError);
    return false;
  }
  const self = ((rows ?? []) as StoryRow[]).find((r) => r.id === item.id);
  if (!self) return false;
  return ((rows ?? []) as StoryRow[]).some((r) => r.id !== item.id && isSameStory(self, r));
}

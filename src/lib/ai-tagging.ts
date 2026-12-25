import { tagItem, tagItemWithAIDetailed, type AITagResult, type CustomTaxonomy } from "./tagger";
import { scoreItem } from "./importance";
import { companyTagsToResolve } from "./entity-tag-link";
import { resolveCompanyNamesToEntityIds } from "./entity-resolver";
import type { FeedItem } from "./database.types";

/**
 * AI tagging for stored items, and the sweep that retries items left with no
 * tags at all.
 *
 * Until Dec 2026 ingest started AI tagging without waiting for it. Vercel
 * stops a function once it has answered, so those calls were often cut off,
 * and with no body (fixed in Dec 2026) rule tags only saw the title. Items
 * that matched no rule and lost their AI call kept zero tags (23% of the
 * 30 days to 2026-12-18).
 */

export interface ItemTags {
  category: string[];
  platform: string[];
  theme: string[];
  company: string[];
}

export interface TaggableItem {
  id: string;
  title: string;
  body: string | null;
  tags: ItemTags;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;

type AITagger = (title: string, body: string | null) => Promise<AITagResult>;

const EMPTY_TAGS: ItemTags = { category: [], platform: [], theme: [], company: [] };

export function asItemTags(raw: unknown): ItemTags {
  const t = (raw && typeof raw === "object" ? raw : {}) as Partial<Record<keyof ItemTags, unknown>>;
  const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  return { category: list(t.category), platform: list(t.platform), theme: list(t.theme), company: list(t.company) };
}

/** Rule tags plus AI themes, companies, platforms and categories, deduplicated. */
export function mergeAITags(
  base: ItemTags,
  ai: { theme: string[]; company: string[]; platform?: string[]; category?: string[] }
): ItemTags {
  return {
    category: [...new Set([...base.category, ...(ai.category ?? [])])],
    platform: [...new Set([...base.platform, ...(ai.platform ?? [])])],
    theme: [...new Set([...base.theme, ...ai.theme])],
    company: [...new Set([...base.company, ...ai.company])],
  };
}

/** One content_tags row per tag value. */
export function tagRows(contentId: string, tags: ItemTags) {
  const rows: { content_id: string; dimension: string; value: string; manual: boolean }[] = [];
  for (const [dimension, values] of Object.entries(tags) as [keyof ItemTags, string[]][]) {
    for (const value of values) rows.push({ content_id: contentId, dimension, value, manual: false });
  }
  return rows;
}

/**
 * Writes merged tags to content.tags and content_tags, and links company tags
 * to entities. `base` is what the item already has. The importance score is
 * worked out again from the saved tags, because ingest scores an item before
 * the AI has tagged it.
 */
export async function saveTags(supabase: Db, item: TaggableItem, merged: ItemTags): Promise<void> {
  // Keep what other steps wrote to content.tags since `item.tags` was read
  // (ingest adds companies from entity resolution and signal extraction).
  const { data: current } = await supabase.from("content").select("tags, sources(source_type)").eq("id", item.id).maybeSingle();
  const stored = asItemTags(current?.tags);
  const union = (a: string[], b: string[]) => [...new Set([...a, ...b])];
  const tags: ItemTags = {
    category: union(stored.category, merged.category),
    platform: union(stored.platform, merged.platform),
    theme: union(stored.theme, merged.theme),
    company: union(stored.company, merged.company),
  };
  const update: { tags: ItemTags; importance_score?: number } = { tags };
  // Without the source type the score could come out lower than the stored one.
  if (current?.sources?.source_type) {
    update.importance_score = scoreItem({ title: item.title, tags, sources: current.sources } as unknown as FeedItem);
  }
  const { error: contentError } = await supabase.from("content").update(update).eq("id", item.id);
  if (contentError) throw new Error(`content.tags update failed: ${contentError.message}`);

  const rows = tagRows(item.id, merged);
  if (rows.length > 0) {
    const { error } = await supabase
      .from("content_tags")
      .upsert(rows, { onConflict: "content_id,dimension,value", ignoreDuplicates: true });
    if (error) throw new Error(`content_tags upsert failed: ${error.message}`);
  }

  const companies = companyTagsToResolve(item.tags.company, merged.company);
  if (companies.length > 0) {
    const entityMap = await resolveCompanyNamesToEntityIds(companies);
    for (const [name, entityId] of entityMap) {
      await supabase
        .from("content_tags")
        .update({ entity_id: entityId })
        .eq("content_id", item.id)
        .eq("dimension", "company")
        .eq("value", name)
        .is("entity_id", null);
    }
  }
}

/**
 * Caps AI calls across the whole process. Ingest tags every source at once,
 * so a per-call pool alone would still send dozens of calls together.
 */
export function createLimiter(max: number) {
  let active = 0;
  const waiting: (() => void)[] = [];
  return async function limit<T>(fn: () => Promise<T>): Promise<T> {
    // A finishing call hands its slot straight to the next waiter, so the
    // count never goes above max.
    if (active >= max) await new Promise<void>((resolve) => waiting.push(resolve));
    else active++;
    try {
      return await fn();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else active--;
    }
  };
}

/** At most 8 Gemini tagging calls in flight in one function instance. */
const aiCallLimit = createLimiter(8);

const PAST_DEADLINE = Symbol("past deadline");

/**
 * One AI call through the shared limiter. The deadline is checked again once
 * a slot is free: a call can wait a long time for a slot when every source
 * ingests at once, and must not start after the deadline.
 */
function limitedAICall(
  tagger: AITagger,
  title: string,
  body: string | null,
  deadline: number | undefined
): Promise<AITagResult | typeof PAST_DEADLINE> {
  return aiCallLimit(async () => {
    if (deadline && Date.now() > deadline) return PAST_DEADLINE;
    return tagger(title, body);
  });
}

/** Runs `fn` over `items`, at most `concurrency` at a time. */
export async function mapPool<T, R>(items: T[], concurrency: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
  return out;
}

export interface AITagRun {
  attempted: number;
  /** Items whose AI call failed (error, rate limit, timeout). */
  failed: number;
  /** First few distinct failure reasons, for logs. */
  errors: string[];
}

/**
 * AI-tags items and saves the result, waiting for every call. At most
 * `concurrency` calls run at once, so a burst does not hit Gemini's rate
 * limit. An item whose call fails keeps its rule tags.
 */
export async function aiTagItems(
  supabase: Db,
  items: TaggableItem[],
  opts: { concurrency?: number; tagger?: AITagger; deadline?: number } = {}
): Promise<AITagRun> {
  const tagger = opts.tagger ?? tagItemWithAIDetailed;
  const run: AITagRun = { attempted: 0, failed: 0, errors: [] };
  const note = (msg: string) => {
    if (run.errors.length < 5 && !run.errors.includes(msg)) run.errors.push(msg);
  };
  await mapPool(items, opts.concurrency ?? 4, async (item) => {
    if (opts.deadline && Date.now() > opts.deadline) return;
    const ai = await limitedAICall(tagger, item.title, item.body, opts.deadline);
    if (ai === PAST_DEADLINE) return;
    run.attempted++;
    if (ai.error) {
      run.failed++;
      note(ai.error);
      return;
    }
    try {
      await saveTags(supabase, item, mergeAITags(item.tags, ai));
    } catch (err) {
      run.failed++;
      note(err instanceof Error ? err.message : String(err));
    }
  });
  return run;
}

export interface SweepResult {
  /** Items in the window that had no content_tags row. */
  untagged: number;
  attempted: number;
  /** Items that have at least one tag after the sweep. */
  nowTagged: number;
  failed: number;
  errors: string[];
}

const PAGE = 1000;

/** Up to `n` items picked at random (partial Fisher-Yates), all of them when there are fewer. */
export function sampleUpTo<T>(items: T[], n: number, random: () => number = Math.random): T[] {
  if (items.length <= n) return [...items];
  const a = [...items];
  for (let i = 0; i < n; i++) {
    const j = i + Math.floor(random() * (a.length - i));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a.slice(0, n);
}

/**
 * Retries items with no content_tags at all: published in the last
 * `sinceDays` days and ingested more than `minAgeMs` ago. Each gets rule tags
 * (now with its body) and an AI call. Stops at `max` items or `deadline`.
 */
export async function sweepUntaggedItems(
  supabase: Db,
  opts: {
    sinceDays?: number;
    minAgeMs?: number;
    max?: number;
    deadline?: number;
    concurrency?: number;
    tagger?: AITagger;
    /** Admin > Tags changes, so the keyword rules use renamed built-in tags (decision 043). */
    custom?: CustomTaxonomy;
    now?: number;
    /** Random source for picking which untagged items to retry (tests pass their own). */
    random?: () => number;
  } = {}
): Promise<SweepResult> {
  const now = opts.now ?? Date.now();
  const since = new Date(now - (opts.sinceDays ?? 30) * 86_400_000).toISOString();
  const ingestedBefore = new Date(now - (opts.minAgeMs ?? 2 * 3_600_000)).toISOString();
  const max = opts.max ?? 80;
  const tagger = opts.tagger ?? tagItemWithAIDetailed;

  type Row = {
    id: string;
    title: string;
    body: string | null;
    tags: unknown;
    sources: { source_type: string } | null;
    content_tags: { dimension: string }[] | null;
  };
  // Every untagged row in the window; a random `max` of them are retried, so
  // items that can never be tagged do not take the same slots every run.
  const untaggedAll: Row[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from("content")
      .select("id, title, body, tags, sources(source_type), content_tags(dimension)")
      .gte("published_at", since)
      .lte("ingested_at", ingestedBefore)
      .order("published_at", { ascending: false })
      .range(from, from + PAGE - 1);
    if (error) throw new Error(`untagged lookup failed: ${error.message}`);
    const rows = (data ?? []) as Row[];
    for (const row of rows) {
      if (!row.content_tags || row.content_tags.length === 0) untaggedAll.push(row);
    }
    if (rows.length < PAGE) break;
  }

  const untagged = sampleUpTo(untaggedAll, max, opts.random ?? Math.random);
  const result: SweepResult = { untagged: untaggedAll.length, attempted: 0, nowTagged: 0, failed: 0, errors: [] };
  const note = (msg: string) => {
    if (result.errors.length < 5 && !result.errors.includes(msg)) result.errors.push(msg);
  };

  await mapPool(untagged, opts.concurrency ?? 8, async (row) => {
    if (opts.deadline && Date.now() > opts.deadline) return;
    const ai = await limitedAICall(tagger, row.title, row.body, opts.deadline);
    if (ai === PAST_DEADLINE) return;
    result.attempted++;
    const stored = asItemTags(row.tags);
    const rules = tagItem(row.title, row.body, row.sources?.source_type ?? "news", opts.custom);
    const base: ItemTags = {
      category: [...new Set([...stored.category, ...rules.category])],
      platform: [...new Set([...stored.platform, ...rules.platform])],
      theme: [...new Set([...stored.theme, ...rules.theme])],
      company: stored.company,
    };
    if (ai.error) {
      result.failed++;
      note(ai.error);
    }
    const merged = ai.error ? base : mergeAITags(base, ai);
    if (tagRows(row.id, merged).length === 0) return;
    try {
      await saveTags(supabase, { id: row.id, title: row.title, body: row.body, tags: EMPTY_TAGS }, merged);
      result.nowTagged++;
    } catch (err) {
      result.failed++;
      note(err instanceof Error ? err.message : String(err));
    }
  });

  return result;
}

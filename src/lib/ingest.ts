import Parser from "rss-parser";
import { createClient } from "@supabase/supabase-js";
import { tagItem, tagItemWithAIDetailed } from "./tagger";
import { extractSignal } from "./signal-extractor";
import { scoreItem } from "./importance";
import { resolveEntitiesFromText, resolveCompanyNamesToEntityIds } from "./entity-resolver";
import { embedContentRows } from "./embeddings";
import { updateOriginClusters } from "./origin-clusters";
import { aiTagItems, sweepUntaggedItems } from "./ai-tagging";
import { getActiveTaxonomy } from "./custom-tags";
import { feedItemExcerpt, fillMissingBodies } from "./feed-text";
import { cleanTitle, rawTitlesByExternalId } from "./title-clean";
import { isGzipParseError, readFeedText } from "./feed-gzip";
import { isRecentEnough, keepForSource } from "./source-filters";
import { HAND_PREFIX, isHandSource, storyUrlKey } from "./story-link";

const FEED_TIMEOUT_MS = 8000; // Reduced from 15s for faster failure on stale feeds
const FEED_HEADERS = { "User-Agent": "AlwaysSchemingTerminal/1.0" };

const parser = new Parser({ timeout: FEED_TIMEOUT_MS, headers: FEED_HEADERS });

async function parseFeed(url: string): Promise<Parser.Output<Record<string, unknown>>> {
  try {
    return await parser.parseURL(url);
  } catch (err) {
    if (!isGzipParseError(err)) throw err;
    return await parser.parseString(await readFeedText(url, FEED_HEADERS, FEED_TIMEOUT_MS));
  }
}

/**
 * Fetch RSS with exponential backoff retry.
 * Max 2 retries with 1s, 2s delays for transient failures.
 */
async function fetchWithRetry(url: string, maxRetries = 2): Promise<Parser.Output<Record<string, unknown>>> {
  let lastError: Error | null = null;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await parseFeed(url);
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
      if (attempt < maxRetries) {
        const delayMs = 1000 * Math.pow(2, attempt);
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }
  }
  throw lastError;
}

export interface IngestResult {
  source: string;
  fetched: number;
  inserted: number;
  filtered: number;
  /** Rows already stored with no body that got this run's feed excerpt. */
  bodiesFilled?: number;
  /** New items whose AI tagging call failed; they keep their rule tags. */
  aiTagFailed?: number;
  errors: string[];
  /** Problems that do not fail the source, e.g. AI tagging failures. */
  notes?: string[];
}

interface SourceRow {
  id: string;
  name: string;
  url: string;
  feed_url: string;
  source_type: string;
  active: boolean;
  last_fetched_at: string | null;
  last_error: string | null;
  consecutive_errors: number;
  last_success_at: string | null;
  created_at: string;
}

// Lazy singleton - avoids creating new client on every call
// TODO: type as ReturnType<typeof createClient<Database>> after migrations run + types regenerated
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let _supabase: any = null;
function getSupabase() {
  if (!_supabase) {
    _supabase = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!,
      { auth: { persistSession: false } }
    );
  }
  return _supabase;
}

/**
 * Time budgets. The cron route may run 60 s and the single-source routes 30 s.
 * AI tagging stops starting new calls at the deadline so the run can still
 * write its logs; items it skips keep their rule tags. Signal scoring runs
 * first and stops earlier, to leave tagging some time: items it skips are
 * scored by the daily extraction, but nothing goes back for skipped tags.
 */
const TIME_KEPT_FOR_TAGGING_MS = 10_000;
const ALL_SOURCES_AI_DEADLINE_MS = 40_000;
const ONE_SOURCE_AI_DEADLINE_MS = 20_000;

/**
 * Fetch and ingest RSS items for a single source.
 * Deduplicates on (source_id, external_id).
 * Logs results to ingestion_logs and tracks errors on sources.
 */
async function ingestSource(source: SourceRow, aiDeadline: number): Promise<IngestResult> {
  const startTime = Date.now();
  const result: IngestResult = {
    source: source.name,
    fetched: 0,
    inserted: 0,
    filtered: 0,
    errors: [],
  };

  const supabase = getSupabase();

  try {
    const feed = await fetchWithRetry(source.feed_url);
    result.fetched = feed.items?.length ?? 0;

    if (!feed.items?.length) {
      // Successful fetch but empty feed — still counts as success, and as a
      // fetch: arXiv's feeds are empty on days it announces nothing.
      await markFetched(supabase, source.id);
      await logIngestion(supabase, source.id, result, startTime, true);
      await updateSourceHealth(supabase, source.id, null);
      return result;
    }

    const rows = feed.items.map((item) => ({
      source_id: source.id,
      external_id: item.guid || item.link || item.title || "",
      title: cleanTitle(item.title || "(no title)"),
      body: feedItemExcerpt(item),
      url: item.link || source.url,
      author: item.creator || item.author || null,
      published_at: item.isoDate || null,
      tags: {},
    }));

    // Filter out invalid URLs, event calendar items, and future-dated stubs
    const validRows = rows.filter((row) => {
      // Skip items with no URL or clearly malformed URLs (no valid TLD boundary)
      if (!row.url) return false;
      try {
        const parsed = new URL(row.url);
        // Skip event calendar items (path starts with /events)
        if (parsed.pathname.startsWith('/events')) return false;
        // Skip items where the URL host doesn't look valid (no dot in hostname means concatenation artifact)
        // e.g. "www.gamedeveloper.comwest.paxsite.com" has too many dots but wrong structure
        // More reliable: skip if URL host contains the source domain concatenated with something else
        // We'll just rely on the URL constructor not throwing; additional heuristic could be added later
        return true;
      } catch {
        // URL constructor throws on malformed URLs — skip these
        return false;
      }
    });

    // Filter future dates (> 7 days in future)
    const now = new Date();
    const maxFuture = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
    const datedRows = validRows.filter((row) => {
      if (row.published_at) {
        const pub = new Date(row.published_at);
        if (pub > maxFuture) return false;
      }
      return true;
    });
    const filteredRows = datedRows.filter(
      (row) =>
        // A new source's first fetch can carry years of posts (OpenAI's feed
        // has about 1,500); only recent items are stored.
        isRecentEnough(row.published_at, now) &&
        // Broad feeds keep only items that match their keyword allowlist.
        keepForSource(source.feed_url, row.title, row.body)
    );

    result.filtered = rows.length - filteredRows.length;

    // A story added by link may turn up in its feed later. Keep the first copy.
    const handAdded = await handAddedKeys(supabase, source.id);
    const newRows =
      handAdded.size === 0 ? filteredRows : filteredRows.filter((row) => !handAdded.has(storyUrlKey(row.url) ?? ""));

    // Rule tags read the feed's own title: suffixes such as "| Opinion" are
    // cut from the stored title but still say what kind of piece it is.
    const rawTitleByExternalId = rawTitlesByExternalId(feed.items);

    // Upsert — on conflict (source_id, external_id) do nothing
    const { data, error } = await supabase
      .from("content")
      .upsert(newRows, { onConflict: "source_id,external_id", ignoreDuplicates: true })
      .select("id, title, body, external_id");

    if (error) {
      result.errors.push(`DB: ${error.message}`);
    } else {
      result.inserted = data?.length ?? 0;

      if (data?.length) await processNewItems(supabase, source, data, rawTitleByExternalId, aiDeadline, result);
    }

    if (!error) {
      // Rows stored while ingest wrote no body (June to Dec 2026) and still in
      // the feed get their excerpt now, after the new rows are tagged. Feeds
      // keep only recent items, so this cannot reach older rows.
      const insertedExternalIds = new Set(
        (data ?? []).map((d: { external_id: string }) => d.external_id)
      );
      result.bodiesFilled = await fillMissingBodies(
        supabase,
        source.id,
        // Older rows still in the feed can be stored already; fill them too.
        datedRows.filter((r) => !insertedExternalIds.has(r.external_id))
      );
    }

    await markFetched(supabase, source.id);

    const success = result.errors.length === 0;
    await logIngestion(supabase, source.id, result, startTime, success);
    await updateSourceHealth(supabase, source.id, success ? null : result.errors.join("; "));
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    result.errors.push(`Fetch: ${msg}`);
    await logIngestion(supabase, source.id, result, startTime, false);
    await updateSourceHealth(supabase, source.id, msg);
  }

  return result;
}

interface NewItem {
  id: string;
  title: string;
  body: string | null;
  external_id: string;
}

/**
 * Everything that happens to a row once it is stored: rule tags, embedding,
 * companies, score, signal and AI tags. Feeds and stories added by link
 * (add-story.ts) share it, so both are treated the same.
 */
export async function processNewItems(
  supabase: ReturnType<typeof getSupabase>,
  source: Pick<SourceRow, "name" | "url" | "source_type">,
  data: NewItem[],
  /** Titles before cleaning, by external_id. */
  rawTitleByExternalId: Map<string, string>,
  aiDeadline: number,
  result: IngestResult
): Promise<void> {
  // Step 1: Apply rule-based tags immediately (no AI blocking)
  // Admin > Tags changes: built-in tags renamed or turned off (decision 043).
  const ruleTaxonomy = await getActiveTaxonomy(supabase);
  const itemsWithRuleTags = data.map((item: { id: string; title: string; body: string | null; external_id: string }) => {
    const tagTitle = rawTitleByExternalId.get(item.external_id) || item.title;
    const ruleTags = tagItem(tagTitle, item.body, source.source_type, ruleTaxonomy);
    return {
      id: item.id,
      title: item.title,
      body: item.body,
      tags: {
        category: ruleTags.category,
        platform: ruleTags.platform,
        theme: ruleTags.theme,
        company: ruleTags.company,
      },
    };
  });

  // Step 2: Batch update items.tags with rule-based tags (parallel DB writes)
  await Promise.all(
    itemsWithRuleTags.map((item: typeof itemsWithRuleTags[0]) =>
      supabase.from("content").update({ tags: item.tags }).eq("id", item.id)
    )
  );

  // Step 2b: Embed new items so ast_brief's vector search can find them.
  // Awaited: Vercel stops work left running after the response.
  await embedContentRows(supabase, data);

  // Step 3: Collect all content_tags rows for single batch upsert
  const allTagRows: { content_id: string; dimension: string; value: string; manual: boolean }[] = [];
  for (const item of itemsWithRuleTags) {
    for (const [dimension, values] of Object.entries(item.tags) as [string, string[]][]) {
      for (const value of values) {
        allTagRows.push({ content_id: item.id, dimension, value, manual: false });
      }
    }
  }
  if (allTagRows.length > 0) {
    const { error: tagError } = await supabase
      .from("content_tags")
      .upsert(allTagRows, { onConflict: "content_id,dimension,value", ignoreDuplicates: true });
    if (tagError) {
      console.error("[ingest] Failed to upsert rule-based content_tags batch:", { error: tagError });
    }
  }

  // Step 4: Entity resolution + signal extraction (uses rule-based tags)
  for (const item of itemsWithRuleTags) {
    const { id, tags } = item;
    try {
      const itemData = data.find((d: { id: string }) => d.id === id);
      if (!itemData) continue;

      // Compute importance score
      const score = scoreItem({
          title: item.title,
          body: item.body,
          tags,
          sources: { name: source.name, url: source.url, source_type: source.source_type }
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      } as any);
      await supabase.from('content').update({ importance_score: score }).eq('id', id);

      const text = `${itemData.title} ${itemData.body || ""}`;
      
      // Resolve entities two ways:
      // 1. Direct lookup: match tagger-written company tag values against entity_aliases by name
      //    (handles cases like "Blizzard" tagged by tagger but alias is "Activision Blizzard")
      // 2. Text scan: find additional entities mentioned in the article text
      const companyTagValues = ((tags as Record<string, string[]>).company || []);
      const [directEntities, textEntities] = await Promise.all([
        resolveCompanyNamesToEntityIds(companyTagValues),
        resolveEntitiesFromText(text),
      ]);

      // Build merged set of resolved entities
      const resolvedEntityMap = new Map<string, { entity_id: string; canonical_name: string; entity_type: string }>();
      for (const textEntity of textEntities) {
        resolvedEntityMap.set(textEntity.entity_id, textEntity);
      }

      // Direct: update existing content_tags rows that have entity_id = null
      for (const [tagValue, entityId] of directEntities) {
        const { error: directError } = await supabase
          .from("content_tags")
          .update({ entity_id: entityId })
          .eq("content_id", id)
          .eq("dimension", "company")
          .eq("value", tagValue)
          .is("entity_id", null);
        if (directError) {
          console.error(`[ingest] Failed to update entity_id for tag "${tagValue}":`, { error: directError });
        }
      }

      const resolvedEntities = [...resolvedEntityMap.values()];
      const hasResolvedEntity = directEntities.size > 0 || resolvedEntities.length > 0;

      // Text-scan: upsert new rows for entities found in text but not already tagged
      for (const entity of resolvedEntities) {
        const { error: entityError } = await supabase
          .from("content_tags")
          .upsert({
            content_id: id,
            dimension: "company",
            value: entity.canonical_name,
            entity_id: entity.entity_id,
            manual: false,
          }, { onConflict: "content_id,dimension,value", ignoreDuplicates: false });
        if (entityError) {
          console.error(`[ingest] Failed to upsert entity-resolved tag for ${id}:`, { error: entityError });
        }
      }

      // Also update content.tags JSONB so chips appear in UI
      if (resolvedEntities.length > 0) {
        const resolvedCompanyNames = resolvedEntities
          .filter(e => e.entity_type === 'company')
          .map(e => e.canonical_name);
        
        if (resolvedCompanyNames.length > 0) {
          const currentTags = tags as Record<string, string[]>;
          const mergedCompanies = [...new Set([
            ...(currentTags.company || []),
            ...resolvedCompanyNames
          ])];
          await supabase
            .from('content')
            .update({ tags: { ...currentTags, company: mergedCompanies } })
            .eq('id', id);
        }
      }

      // Try signal extraction (non-blocking, errors logged internally)
      const itemForSignal = {
        id,
        title: item.title,
        body: item.body,
        tags,
        sources: { source_type: source.source_type },
      };

      const signalCompanies = await extractSignal({
        supabase,
        item: itemForSignal,
        hasResolvedEntity,
        deadline: aiDeadline - TIME_KEPT_FOR_TAGGING_MS,
      });

      // Resolve signal company names and update content_tags
      if (signalCompanies && signalCompanies.length > 0) {
        const signalEntityMap = await resolveCompanyNamesToEntityIds(signalCompanies);
        for (const [name, entityId] of signalEntityMap) {
          await supabase.from("content_tags").upsert({
            content_id: id,
            dimension: "company",
            value: name,
            entity_id: entityId,
            manual: false,
          }, { onConflict: "content_id,dimension,value", ignoreDuplicates: false });
        }
        // Also update content.tags JSONB if new companies were resolved
        if (signalEntityMap.size > 0) {
          const currentTags = tags as Record<string, string[]>;
          const merged = [...new Set([...(currentTags.company || []), ...signalCompanies])];
          await supabase.from("content").update({ tags: { ...currentTags, company: merged } }).eq("id", id);
        }
      }
    } catch (err) {
      // Entity resolution or signal extraction failed — log but don't break ingestion
      console.warn(`[ingest] Entity resolution/signal extraction failed for item ${id}:`, err);
    }
  }

  // Step 5: AI tags, awaited. (They were fire-and-forget until Dec 2026,
  // and Vercel stops work left running after the response, so many
  // items never got them.) The untagged sweep in ingestAll retries
  // items that still have no tags.
  // Admin-added tags (Admin > Tags, decision 040) join the built-in ones.
  const custom = await getActiveTaxonomy(supabase);
  const aiRun = await aiTagItems(supabase, itemsWithRuleTags, {
    deadline: aiDeadline,
    tagger: (title, body) => tagItemWithAIDetailed(title, body, custom),
  });
  result.aiTagFailed = aiRun.failed;
  if (aiRun.failed > 0) {
    result.notes = [
      ...(result.notes ?? []),
      `AI tagging: ${aiRun.failed} of ${aiRun.attempted} failed (${aiRun.errors.join("; ")})`,
    ];
  }
  const skipped = itemsWithRuleTags.length - aiRun.attempted;
  if (skipped > 0) {
    result.notes = [...(result.notes ?? []), `AI tagging: ${skipped} skipped (time budget)`];
  }
}

/** Link keys of this source's stories that were added by hand (decision 064). */
async function handAddedKeys(supabase: ReturnType<typeof getSupabase>, sourceId: string): Promise<Set<string>> {
  const { data, error } = await supabase
    .from("content")
    .select("external_id")
    .eq("source_id", sourceId)
    .like("external_id", `${HAND_PREFIX}%`)
    .order("ingested_at", { ascending: false })
    .limit(500);
  if (error) console.warn("[ingest] Could not look up stories added by hand:", error.message);
  return new Set(((data ?? []) as { external_id: string }[]).map((r) => r.external_id.slice(HAND_PREFIX.length)));
}

/** Record that the feed was read, whether or not it had items. Health checks read this. */
async function markFetched(supabase: ReturnType<typeof getSupabase>, sourceId: string) {
  await supabase
    .from("sources")
    .update({ last_fetched_at: new Date().toISOString() })
    .eq("id", sourceId);
}

/**
 * Log ingestion result to ingestion_logs table.
 */
async function logIngestion(
  supabase: ReturnType<typeof getSupabase>,
  sourceId: string,
  result: IngestResult,
  startTime: number,
  success: boolean
) {
  try {
    await supabase.from("ingestion_logs").insert({
      source_id: sourceId,
      fetched: result.fetched,
      inserted: result.inserted,
      // Notes (AI tagging failures) are logged so the admin ingestion log
      // shows them, but they do not mark the run as failed.
      errors: [...result.errors, ...(result.notes ?? [])],
      success,
      duration_ms: Date.now() - startTime,
    });
  } catch {
    // Don't let logging failures break ingestion
  }
}

/**
 * Update source health tracking columns.
 * On success: clear error, reset consecutive count, update last_success_at.
 * On failure: set error message, increment consecutive count.
 */
async function updateSourceHealth(
  supabase: ReturnType<typeof getSupabase>,
  sourceId: string,
  errorMsg: string | null
) {
  try {
    if (errorMsg) {
      // Failure — increment consecutive errors
      await supabase.rpc("increment_source_errors", {
        sid: sourceId,
        err: errorMsg,
      }).then(async (res: { error: Error | null }) => {
        // Fallback if RPC doesn't exist yet
        if (res.error) {
          const { data: source } = await supabase
            .from("sources")
            .select("consecutive_errors")
            .eq("id", sourceId)
            .single();
          await supabase
            .from("sources")
            .update({
              last_error: errorMsg,
              consecutive_errors: (source?.consecutive_errors || 0) + 1,
            })
            .eq("id", sourceId);
        }
      });
    } else {
      // Success — clear errors
      await supabase
        .from("sources")
        .update({
          last_error: null,
          consecutive_errors: 0,
          last_success_at: new Date().toISOString(),
        })
        .eq("id", sourceId);
    }
  } catch {
    // Don't let health tracking break ingestion
  }
}

/**
 * Ingest a single source by ID. Returns the result.
 */
export async function ingestOne(sourceId: string): Promise<IngestResult> {
  const supabase = getSupabase();
  const { data: source, error } = await supabase
    .from("sources")
    .select("*")
    .eq("id", sourceId)
    .single();

  if (error || !source) {
    return { source: "unknown", fetched: 0, inserted: 0, filtered: 0, errors: [`Source not found: ${sourceId}`] };
  }

  if (isHandSource(source.feed_url)) {
    return { source: source.name, fetched: 0, inserted: 0, filtered: 0, errors: ["This source has no feed: its stories are added by link"] };
  }

  return ingestSource(source as SourceRow, Date.now() + ONE_SOURCE_AI_DEADLINE_MS);
}

/**
 * Ingest all active sources. Returns results per source.
 */
export async function ingestAll(): Promise<IngestResult[]> {
  const supabase = getSupabase();
  const { data: active, error } = await supabase
    .from("sources")
    .select("*")
    .eq("active", true);

  if (error) throw new Error(`Failed to load sources: ${error.message}`);
  const sources = ((active ?? []) as SourceRow[]).filter((s) => !isHandSource(s.feed_url));
  if (!sources.length) return [];

  const startedAt = Date.now();

  // Run in parallel (sources are independent)
  const settled = await Promise.allSettled(
    sources.map((s: SourceRow) => ingestSource(s, startedAt + ALL_SOURCES_AI_DEADLINE_MS))
  );

  const results: IngestResult[] = settled.map((r, i) =>
    r.status === "fulfilled"
      ? r.value
      : {
          source: (sources[i] as SourceRow).name,
          fetched: 0,
          inserted: 0,
          filtered: 0,
          errors: [r.reason?.message || "Unknown error"],
        }
  );

  // Origins first: a few seconds of reads. The untagged sweep can use the rest.
  results.push(await markOrigins(supabase, startedAt));
  results.push(await retryUntagged(supabase, startedAt));
  return results;
}

const ORIGINS_START_BY_MS = 45_000;
const ORIGINS_STOP_BY_MS = 55_000;

/**
 * Links near-duplicate stories to their first report (content.origin_cluster_id)
 * over the last week. Reported as its own row in the ingest results.
 */
async function markOrigins(
  supabase: ReturnType<typeof getSupabase>,
  startedAt: number
): Promise<IngestResult> {
  const row: IngestResult = { source: "Origin clusters", fetched: 0, inserted: 0, filtered: 0, errors: [], notes: [] };
  if (Date.now() - startedAt > ORIGINS_START_BY_MS) {
    row.notes!.push("skipped: ingest used the time budget");
    return row;
  }
  try {
    const run = await updateOriginClusters(supabase, { deadline: startedAt + ORIGINS_STOP_BY_MS });
    row.fetched = run.items;
    row.inserted = run.updated;
    row.notes!.push(
      `${run.items} items checked, ${run.repeats} repeat an earlier story, ${run.updated} links written` +
        (run.skipped > 0 ? `, ${run.skipped} groups left for the next run` : "")
    );
  } catch (err) {
    row.notes!.push(`origin clusters failed: ${err instanceof Error ? err.message : String(err)}`);
  }
  return row;
}

/** The ingest route may run 60 s; the sweep starts only with time to spare. */
const SWEEP_START_BY_MS = 30_000;
const SWEEP_STOP_BY_MS = 50_000;

/**
 * Retries items from the last 30 days that were ingested over 2 hours ago and
 * still have no tags. Reported as its own row in the ingest results.
 */
async function retryUntagged(
  supabase: ReturnType<typeof getSupabase>,
  startedAt: number
): Promise<IngestResult> {
  const row: IngestResult = { source: "Untagged retry", fetched: 0, inserted: 0, filtered: 0, errors: [], notes: [] };
  if (Date.now() - startedAt > SWEEP_START_BY_MS) {
    row.notes!.push("skipped: ingest used the time budget");
    return row;
  }
  try {
    const custom = await getActiveTaxonomy(supabase);
    const sweep = await sweepUntaggedItems(supabase, {
      deadline: startedAt + SWEEP_STOP_BY_MS,
      tagger: (title, body) => tagItemWithAIDetailed(title, body, custom),
      custom,
    });
    row.fetched = sweep.untagged;
    row.inserted = sweep.nowTagged;
    row.aiTagFailed = sweep.failed;
    row.notes!.push(
      `${sweep.untagged} untagged, ${sweep.attempted} retried, ${sweep.nowTagged} now tagged` +
        (sweep.failed > 0 ? `, ${sweep.failed} failed (${sweep.errors.join("; ")})` : "")
    );
  } catch (err) {
    row.notes!.push(`sweep failed: ${err instanceof Error ? err.message : String(err)}`);
  }
  return row;
}

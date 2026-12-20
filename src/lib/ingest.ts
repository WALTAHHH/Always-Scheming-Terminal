import Parser from "rss-parser";
import { createClient } from "@supabase/supabase-js";
import { tagItem, tagItemWithAI } from "./tagger";
import { extractSignal } from "./signal-extractor";
import { scoreItem } from "./importance";
import { resolveEntitiesFromText, resolveCompanyNamesToEntityIds } from "./entity-resolver";
import { companyTagsToResolve } from "./entity-tag-link";
import { embedContentRows } from "./embeddings";
import { feedItemExcerpt } from "./feed-text";

const parser = new Parser({
  timeout: 8000, // Reduced from 15s for faster failure on stale feeds
  headers: {
    "User-Agent": "AlwaysSchemingTerminal/1.0",
  },
});

/**
 * Fetch RSS with exponential backoff retry.
 * Max 2 retries with 1s, 2s delays for transient failures.
 */
async function fetchWithRetry(url: string, maxRetries = 2): Promise<Parser.Output<Record<string, unknown>>> {
  let lastError: Error | null = null;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await parser.parseURL(url);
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
  errors: string[];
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
 * Apply AI tags asynchronously to items (fire-and-forget).
 * Augments existing rule-based tags with AI-detected companies/themes.
 * Does NOT block ingestion — failures are logged but don't propagate.
 */
async function applyAITagsAsync(
  supabase: ReturnType<typeof getSupabase>,
  items: { id: string; title: string; body: string | null; tags: { category: string[]; platform: string[]; theme: string[]; company: string[] } }[],
  sourceType: string
): Promise<void> {
  // Run AI tagging in parallel for all items (with 4s timeout per call)
  const aiTagPromises = items.map(async (item) => {
    try {
      const aiTags = await tagItemWithAI(item.title, item.body);
      
      // Merge AI tags with existing rule-based tags (dedupe)
      const mergedTags = {
        category: item.tags.category, // AI doesn't tag category
        platform: item.tags.platform, // AI doesn't tag platform
        theme: [...new Set([...item.tags.theme, ...aiTags.theme])],
        company: [...new Set([...item.tags.company, ...aiTags.company])],
      };

      // Update content.tags JSONB column
      const { error: contentUpdateError } = await supabase.from("content").update({ tags: mergedTags }).eq("id", item.id);
      if (contentUpdateError) {
        console.error(`[AI tag async] Failed to update content.tags for item ${item.id}:`, { error: contentUpdateError });
      }

      // Add new AI-discovered tags to content_tags (won't duplicate existing ones)
      const newTagRows: { content_id: string; dimension: string; value: string; manual: boolean }[] = [];
      for (const theme of aiTags.theme) {
        if (!item.tags.theme.includes(theme)) {
          newTagRows.push({ content_id: item.id, dimension: "theme", value: theme, manual: false });
        }
      }
      for (const company of aiTags.company) {
        if (!item.tags.company.includes(company)) {
          newTagRows.push({ content_id: item.id, dimension: "company", value: company, manual: false });
        }
      }

      if (newTagRows.length > 0) {
        const { error } = await supabase
          .from("content_tags")
          .upsert(newTagRows, { onConflict: "content_id,dimension,value", ignoreDuplicates: true });
        if (error) {
          console.error(`[AI tag async] Failed to upsert content_tags for item ${item.id}:`, { error });
        }
      }

      // After upserting AI company tag rows — resolve entity_ids for every
      // company tag on the item, including the ones the AI just added.
      // (This once used only item.tags.company, so AI-added tags such as
      // "Capcom" were never linked even when the alias existed.)
      const aiCompanies = companyTagsToResolve(item.tags.company, aiTags.company);
      if (aiCompanies.length > 0) {
        const aiEntityMap = await resolveCompanyNamesToEntityIds(aiCompanies);
        for (const [name, entityId] of aiEntityMap) {
          await supabase.from("content_tags").update({ entity_id: entityId })
            .eq("content_id", item.id)
            .eq("dimension", "company")
            .eq("value", name)
            .is("entity_id", null);
        }
      }

      return { id: item.id, success: true };
    } catch (err) {
      console.error(`[AI tag async] Failed for item ${item.id}:`, err);
      return { id: item.id, success: false };
    }
  });

  await Promise.allSettled(aiTagPromises);
}

/**
 * Fetch and ingest RSS items for a single source.
 * Deduplicates on (source_id, external_id).
 * Logs results to ingestion_logs and tracks errors on sources.
 */
async function ingestSource(source: SourceRow): Promise<IngestResult> {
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
      // Successful fetch but empty feed — still counts as success
      await logIngestion(supabase, source.id, result, startTime, true);
      await updateSourceHealth(supabase, source.id, null);
      return result;
    }

    const rows = feed.items.map((item) => ({
      source_id: source.id,
      external_id: item.guid || item.link || item.title || "",
      title: item.title || "(no title)",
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
    const filteredRows = validRows.filter((row) => {
      if (row.published_at) {
        const pub = new Date(row.published_at);
        if (pub > maxFuture) return false;
      }
      return true;
    });

    result.filtered = rows.length - filteredRows.length;

    // Upsert — on conflict (source_id, external_id) do nothing
    const { data, error } = await supabase
      .from("content")
      .upsert(filteredRows, { onConflict: "source_id,external_id", ignoreDuplicates: true })
      .select("id, title, body, external_id");

    if (error) {
      result.errors.push(`DB: ${error.message}`);
    } else {
      result.inserted = data?.length ?? 0;

      // Items stored while ingest wrote no body (June to Dec 2026) and still
      // in the feed get their excerpt now. Feeds keep only recent items, so
      // this cannot reach older rows.
      const insertedExternalIds = new Set(
        (data ?? []).map((d: { external_id: string }) => d.external_id)
      );
      result.bodiesFilled = await fillMissingBodies(
        supabase,
        source.id,
        filteredRows.filter((r) => !insertedExternalIds.has(r.external_id))
      );

      // Tag newly inserted items (rule-based only, AI tags applied async)
      if (data?.length) {
        // Step 1: Apply rule-based tags immediately (no AI blocking)
        const itemsWithRuleTags = data.map((item: { id: string; title: string; body: string | null }) => {
          const ruleTags = tagItem(item.title, item.body, source.source_type);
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
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const score = scoreItem({
                title: item.title,
                body: item.body,
                tags,
                sources: { name: source.name, url: source.url, source_type: source.source_type }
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

        // Step 5: Apply AI tags asynchronously (fire-and-forget, won't block ingestion)
        applyAITagsAsync(supabase, itemsWithRuleTags, source.source_type).catch((err) => {
          console.error("[ingest] AI tagging async batch failed:", err);
        });
      }
    }

    // Update last_fetched_at
    await supabase
      .from("sources")
      .update({ last_fetched_at: new Date().toISOString() })
      .eq("id", source.id);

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

const FILL_CHUNK = 25;

/**
 * Sets `body` on rows of this source that are stored with a null body, using
 * the excerpt the feed gives now. Never overwrites a body that is set.
 * Returns how many rows were filled.
 */
async function fillMissingBodies(
  supabase: ReturnType<typeof getSupabase>,
  sourceId: string,
  rows: { external_id: string; body: string | null }[]
): Promise<number> {
  const withBody = rows.filter((r) => r.body && r.external_id);
  let filled = 0;
  for (let i = 0; i < withBody.length; i += FILL_CHUNK) {
    const chunk = withBody.slice(i, i + FILL_CHUNK);
    const { data: missing, error } = await supabase
      .from("content")
      .select("id, external_id")
      .eq("source_id", sourceId)
      .is("body", null)
      .in("external_id", chunk.map((r) => r.external_id));
    if (error) {
      console.error("[ingest] Failed to look up rows missing a body:", { error });
      continue;
    }
    for (const row of (missing ?? []) as { id: string; external_id: string }[]) {
      const body = chunk.find((r) => r.external_id === row.external_id)?.body;
      if (!body) continue;
      const { error: updateError } = await supabase
        .from("content")
        .update({ body })
        .eq("id", row.id)
        .is("body", null);
      if (updateError) {
        console.error(`[ingest] Failed to fill body for ${row.id}:`, { error: updateError });
      } else {
        filled++;
      }
    }
  }
  return filled;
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
      errors: result.errors,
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

  return ingestSource(source as SourceRow);
}

/**
 * Ingest all active sources. Returns results per source.
 */
export async function ingestAll(): Promise<IngestResult[]> {
  const supabase = getSupabase();
  const { data: sources, error } = await supabase
    .from("sources")
    .select("*")
    .eq("active", true);

  if (error) throw new Error(`Failed to load sources: ${error.message}`);
  if (!sources?.length) return [];

  // Run in parallel (sources are independent)
  const results = await Promise.allSettled(
    sources.map((s: SourceRow) => ingestSource(s))
  );

  return results.map((r, i) =>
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
}

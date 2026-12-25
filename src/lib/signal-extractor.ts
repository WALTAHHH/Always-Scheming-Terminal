/**
 * Signal extraction pipeline for AST.
 *
 * Handles:
 * 1. Signal gate — determines if an item is worth extracting a signal from
 * 2. Scoring — the shared rubric-v2 scorer (./signal-scoring.ts, decision 010)
 * 3. Writes to signals table when the score reaches SIGNAL_MIN_SCORE
 *
 * Signal extraction MUST NOT break ingestion — all errors are caught and logged.
 */

import { SIGNAL_CATEGORIES } from "./tagger";
import { scoreItem } from "./importance";
import { loadCompanyContext, rawOutput, scoreArticle, SCORING_MODEL, SIGNAL_MIN_SCORE } from "./signal-scoring";
import type { Database } from "./database.types";

// Type for the signals insert payload (at least this is checked)
type SignalInsert = Database["public"]["Tables"]["signals"]["Insert"];

// ── Gate Logic ─────────────────────────────────────────────────────

export interface ItemForGate {
  id: string;
  title: string;
  body: string | null;
  tags: Record<string, string[]>;
  sources?: { source_type: string };
}

/**
 * Determine if an item should have a signal extracted.
 *
 * Gate fires if:
 * - importance_score >= 0.4 AND category is one of [earnings, m-and-a, fundraising, layoffs, leadership, shutdown, regulatory, sales]
 * - OR: at least one entity is resolved (company tag with entity_id) AND category is not null
 */
export function shouldExtractSignal(
  item: ItemForGate,
  importanceScore: number,
  hasResolvedEntity: boolean
): boolean {
  const categories = item.tags.category || [];
  const highValueCategories = SIGNAL_CATEGORIES;

  // Path 1: High importance + high value category
  if (importanceScore >= 0.4 && categories.some((cat) => highValueCategories.includes(cat))) {
    return true;
  }

  // Path 2: Has entity + has category
  if (hasResolvedEntity && categories.length > 0) {
    return true;
  }

  // Path 3: AI tagger found company names + high-value category
  // (entity may not be in DB yet, but article is clearly about a named company)
  const hasAICompanies = (item.tags.company || []).length > 0;
  if (hasAICompanies && categories.some(cat => highValueCategories.includes(cat))) {
    return true;
  }

  return false;
}

// ── Public API ─────────────────────────────────────────────────────

interface ExtractSignalOptions {
  supabase: any; // TODO: type as SupabaseClient<Database> after migrations run + types regenerated
  item: {
    id: string;
    title: string;
    body: string | null;
    tags: Record<string, string[]>;
    sources?: { source_type: string };
  };
  hasResolvedEntity: boolean;
  /** After this time (ms), nothing is scored; the item stays queued for the daily extraction. Required, so a caller with a time limit cannot forget it. */
  deadline: number | undefined;
}

/**
 * Extract and store signal for an item if it passes the gate.
 * Non-throwing — all errors are caught and logged.
 */
export async function extractSignal(options: ExtractSignalOptions): Promise<string[] | null> {
  const { supabase, item, hasResolvedEntity, deadline } = options;
  let companies: string[] | null = null;

  try {
    // Compute importance score (gate dependency)
    const importanceScore = scoreItem(item as Parameters<typeof scoreItem>[0]);

    // Check gate
    if (!shouldExtractSignal(item, importanceScore, hasResolvedEntity)) {
      return null; // Silent — gate didn't fire
    }
    if (deadline !== undefined && Date.now() >= deadline) {
      console.warn(`[signal-extractor] Out of time; item ${item.id} is left for the daily extraction`);
      return null;
    }

    const apiKey = process.env.GOOGLE_AI_API_KEY;
    if (!apiKey) {
      console.warn("[signal-extractor] GOOGLE_AI_API_KEY not set, skipping signal extraction");
      return null;
    }

    // Company context (listed or private, market cap, segment) from resolved tags.
    const companyTags = item.tags.company || [];
    const lookup = await loadCompanyContext(supabase, [item.id]);
    if (lookup.failed) console.warn(`[signal-extractor] Company context lookup failed for item ${item.id}; scoring without it`);
    const result = await scoreArticle(
      { title: item.title, body: item.body, companyTags, categories: item.tags.category || [] },
      lookup.forArticle(item.id, companyTags),
      apiKey,
      { timeoutMs: 6000 }
    );
    if ("error" in result) {
      // LLM failed or timed out — log but don't break ingestion
      console.warn(`[signal-extractor] Failed to extract signal for item ${item.id}: ${result.error}`);
      return null;
    }
    const signal = result.scored;

    companies = signal.companies || [];

    // Marked items are not scored again by the daily extraction route.
    const markProcessed = () =>
      supabase.from("content").update({ signals_extracted_at: new Date().toISOString() }).eq("id", item.id);

    // Below the threshold: not a signal (roundups and commentary always land here).
    if (signal.investment_relevance_score < SIGNAL_MIN_SCORE) {
      await markProcessed();
      return companies;
    }

    // Write to signals table
    const payload: SignalInsert = {
      content_id: item.id,
      signal_type: signal.signal_type,
      summary: signal.summary,
      investment_relevance_score: signal.investment_relevance_score,
      raw_llm_output: rawOutput(signal) as unknown as SignalInsert["raw_llm_output"],
      model_used: SCORING_MODEL,
    };

    const { error } = await supabase.from("signals").insert(payload);

    if (error) {
      console.warn(`[signal-extractor] Failed to write signal for item ${item.id}:`, error.message);
      return companies; // Left unmarked, so the daily extraction tries again.
    }
    await markProcessed();
  } catch (err) {
    // Catch-all — signal extraction must never break ingestion
    console.error(`[signal-extractor] Unexpected error for item ${item.id}:`, err);
  }

  return companies;
}

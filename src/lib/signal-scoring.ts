/**
 * Live relevance scoring (rubric v2), shared by the ingest path
 * (src/lib/signal-extractor.ts), the daily extraction route
 * (/api/admin/extract-signals) and the admin score preview.
 *
 * The prompt and the score formula are in ./signal-prompt.ts. This module adds
 * the Gemini call, company context from resolved company tags, and the
 * threshold below which no signal is stored. Decision 010 explains the choices.
 */
import { generationConfig, HELIUM } from "./gemini-models";
import {
  buildSignalPrompt,
  parseScoredSignal,
  withFormatBackstop,
  type CompanyContext,
  type ScoredSignal,
} from "./signal-prompt";

/** Stored in raw_llm_output so old and new scores can be told apart. */
export const SCORING_VERSION = "rubric-v2";

/**
 * Signals scoring below this are not stored. Roundups and commentary are
 * capped at 0.35, so they never become signals; news that only involves
 * private companies tops out at 0.45 and mostly lands under the threshold
 * (see liftPrivateNews).
 */
export const SIGNAL_MIN_SCORE = 0.4;

/** News about a big private company that counts as a signal. Launches are left out on purpose (decision 069). */
const PRIVATE_NEWS_TYPES = new Set(["acquisition", "fundraising", "layoffs", "leadership", "regulatory", "shutdown"]);

/**
 * Raises news about a major private company to the threshold, so it is stored
 * as the lowest-ranked kind of signal. The formula alone gives it 0.29 or 0.37
 * when no listed company is affected. A story that also tags a listed company
 * keeps its score: the model already rated the effect on that one as none.
 */
export function liftPrivateNews(scored: ScoredSignal, companies: CompanyContext[]): ScoredSignal {
  const { listed_impact, scale, certainty, format } = scored.factors;
  const lifts =
    scored.investment_relevance_score < SIGNAL_MIN_SCORE &&
    format === "news" &&
    listed_impact === 0 &&
    scale >= 2 &&
    certainty >= 1 &&
    PRIVATE_NEWS_TYPES.has(scored.signal_type) &&
    companies.length > 0 &&
    !companies.some((c) => c.isPublic === true);
  return lifts ? { ...scored, investment_relevance_score: SIGNAL_MIN_SCORE } : scored;
}

export const SCORING_MODEL = HELIUM;
const GEMINI_URL = `https://generativelanguage.googleapis.com/v1beta/models/${SCORING_MODEL}:generateContent`;

/** Minimal query surface, so tests can pass a stub. */
export interface ScoringDb {
  from(table: string): any; // eslint-disable-line @typescript-eslint/no-explicit-any
}

export interface ArticleToScore {
  title: string;
  body: string | null;
  /** Raw company tag values on the article (content.tags.company). */
  companyTags: string[];
  categories: string[];
}

export type ScoreResult = { scored: ScoredSignal } | { error: string };

/** Call Gemini with the rubric prompt. Never throws; errors come back as short strings. */
export async function scoreArticle(
  article: ArticleToScore,
  companies: CompanyContext[],
  apiKey: string,
  { timeoutMs = 10_000, fetchImpl = fetch }: { timeoutMs?: number; fetchImpl?: typeof fetch } = {}
): Promise<ScoreResult> {
  const prompt = buildSignalPrompt({
    title: article.title,
    body: article.body,
    companies,
    categories: article.categories,
  });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(GEMINI_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: generationConfig(SCORING_MODEL, { short: true }),
      }),
      signal: controller.signal,
    });
    if (!res.ok) return { error: `Gemini ${res.status}` };
    const data = await res.json();
    const parsed = parseScoredSignal(data?.candidates?.[0]?.content?.parts?.[0]?.text);
    if (!parsed) return { error: "Unreadable reply" };
    return { scored: liftPrivateNews(withFormatBackstop(parsed, article.title), companies) };
  } catch (err) {
    return { error: (err as Error).name === "AbortError" ? "Timed out" : "Request failed" };
  } finally {
    clearTimeout(timer);
  }
}

interface TagRow {
  content_id: string;
  value: string;
  entity: { canonical_name: string; is_public: boolean | null; market_cap_b: number | null; segment: string | null } | null;
}

interface ResolvedCompanies {
  contexts: CompanyContext[];
  rawValues: Set<string>;
}

export interface CompanyContextLookup {
  /** Company context for one article: resolved entities first, then unresolved tag names. */
  forArticle(contentId: string, companyTags: string[]): CompanyContext[];
  /** True when the lookup failed; articles are then scored with names only. */
  failed: boolean;
}

/**
 * Load listed/private, market cap and segment for the companies tagged on
 * these articles. Uses resolved company tags (entity_id set through aliases),
 * so "Blizzard" in a story still finds Activision Blizzard.
 */
export async function loadCompanyContext(db: ScoringDb, contentIds: string[]): Promise<CompanyContextLookup> {
  const resolved = new Map<string, ResolvedCompanies>();
  let failed = false;
  if (contentIds.length) {
    const { data, error } = await db
      .from("content_tags")
      .select("content_id, value, entity:entities (canonical_name, is_public, market_cap_b, segment)")
      .in("content_id", contentIds)
      .eq("dimension", "company")
      .not("entity_id", "is", null);
    if (error) {
      failed = true;
    } else {
      for (const t of (data ?? []) as TagRow[]) {
        if (!t.entity) continue;
        const entry = resolved.get(t.content_id) ?? { contexts: [], rawValues: new Set<string>() };
        entry.rawValues.add(t.value);
        if (!entry.contexts.some((c) => c.name === t.entity!.canonical_name)) {
          entry.contexts.push({
            name: t.entity.canonical_name,
            isPublic: t.entity.is_public,
            marketCapB: t.entity.market_cap_b,
            segment: t.entity.segment,
          });
        }
        resolved.set(t.content_id, entry);
      }
    }
  }
  return {
    failed,
    forArticle(contentId, companyTags) {
      const entry = resolved.get(contentId);
      const known = entry?.contexts ?? [];
      const unresolved = companyTags
        .filter((n) => !entry?.rawValues.has(n) && !known.some((c) => c.name === n))
        .map((n) => ({ name: n, isPublic: null, marketCapB: null, segment: null }));
      return [...known, ...unresolved];
    },
  };
}

/** What goes in signals.raw_llm_output. `reasoning` stays top-level: the API reads it there. */
export function rawOutput(scored: ScoredSignal): Record<string, unknown> {
  return { ...scored, scoring_version: SCORING_VERSION };
}

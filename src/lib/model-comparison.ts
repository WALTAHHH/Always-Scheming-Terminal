/**
 * Admin check: run the live scoring, tagging and brief prompts on another
 * Gemini model, over the same stored stories, so a model change can be judged
 * before it ships. Read-only: nothing is written.
 *
 * The live functions are called as they are. Only their fetch is swapped, by
 * one that sends the request to the chosen model and counts time and tokens.
 */
import { BRIEF_MODEL, findBriefArticles, synthesizeBrief } from "./brief";
import { loadCompanyContext, scoreArticle, SCORING_MODEL, type ScoringDb } from "./signal-scoring";
import { tagItemWithAIDetailed, type CustomTaxonomy } from "./tagger";

export const LIVE_MODEL = SCORING_MODEL;
export const COMPARE_MODELS = [
  LIVE_MODEL,
  "gemini-3.1-flash-lite",
  "gemini-3.5-flash-lite",
  "gemini-3.8-flash",
  "gemini-helium",
] as const;
export type CompareModel = (typeof COMPARE_MODELS)[number];
export const COMPARE_TASKS = ["scores", "tags", "briefs"] as const;
export type CompareTask = (typeof COMPARE_TASKS)[number];
export const THINKING_LEVELS = ["minimal", "low"] as const;
export type ThinkingLevel = (typeof THINKING_LEVELS)[number];

const STORIES = 60;
const CONCURRENCY = 5;
/** Room for thinking, which newer models count against the answer's limit. */
const NEWER_MODEL_OUTPUT_TOKENS = 2_000;

/** Questions of the kinds a brief must handle: current, broad, one company, and two AST cannot answer. */
export const BRIEF_QUESTIONS = [
  "What is the FTC alleging against Roblox?",
  "Which studios announced layoffs or closures this month?",
  "What has Tencent bought, sold or shut down recently?",
  "How are console sales trending?",
  "What are the risks to Unity's business?",
  "How is generative AI changing game development costs?",
  "What was Nintendo's operating margin in 2009?",
  "What is the best pasta recipe?",
];

export interface Usage {
  calls: number;
  /** Tokens billed; output includes the model's thinking. */
  input_tokens: number;
  output_tokens: number;
  /** Slowest and middle call, in ms. */
  median_ms: number;
  max_ms: number;
  /** Google's first error message, when a call was refused. */
  first_error: string | null;
}

/** A fetch that sends the live request to `model`. The live model's request goes out unchanged. */
export function fetchForModel(model: CompareModel, thinking: ThinkingLevel, fetchImpl: typeof fetch = fetch) {
  const times: number[] = [];
  let input = 0;
  let output = 0;
  let firstError: string | null = null;

  const swapped: typeof fetch = async (url, init) => {
    let body = init?.body;
    if (model !== LIVE_MODEL) {
      const request = JSON.parse(String(body));
      const hadLimit = request.generationConfig?.maxOutputTokens !== undefined;
      request.generationConfig = {
        thinkingConfig: { thinkingLevel: thinking },
        ...(hadLimit ? { maxOutputTokens: NEWER_MODEL_OUTPUT_TOKENS } : {}),
      };
      body = JSON.stringify(request);
    }
    const started = Date.now();
    const res = await fetchImpl(String(url).replace(/models\/[^:/]+:/, `models/${model}:`), { ...init, body });
    const data = await res.json().catch(() => null);
    times.push(Date.now() - started);
    if (!res.ok) {
      firstError ??= `${res.status}: ${String(data?.error?.message ?? "no message").slice(0, 300)}`;
      return Response.json(data, { status: res.status });
    }
    input += data?.usageMetadata?.promptTokenCount ?? 0;
    output += (data?.usageMetadata?.candidatesTokenCount ?? 0) + (data?.usageMetadata?.thoughtsTokenCount ?? 0);
    return Response.json(data);
  };

  const usage = (): Usage => {
    const sorted = [...times].sort((a, b) => a - b);
    return {
      calls: times.length,
      input_tokens: input,
      output_tokens: output,
      median_ms: sorted[Math.floor(sorted.length / 2)] ?? 0,
      max_ms: sorted.at(-1) ?? 0,
      first_error: firstError,
    };
  };
  return { fetch: swapped, usage };
}

interface StoryRow {
  id: string;
  title: string;
  body: string | null;
  tags: Record<string, string[]> | null;
}

async function mapLimited<T, R>(items: T[], run: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await run(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, items.length) }, worker));
  return out;
}

export interface CompareOptions {
  task: CompareTask;
  model: CompareModel;
  thinking: ThinkingLevel;
  /** Only stories stored before this time, so every run sees the same ones. */
  before: string;
  apiKey: string;
  custom?: CustomTaxonomy;
  fetchImpl?: typeof fetch;
}

export async function runModelComparison(db: ScoringDb, options: CompareOptions) {
  const { task, model, thinking, before, apiKey, custom, fetchImpl } = options;
  const swap = fetchForModel(model, thinking, fetchImpl);

  if (task === "briefs") {
    const now = new Date(before);
    const rows = await mapLimited(BRIEF_QUESTIONS, async (query) => {
      const { articles, miss } = await findBriefArticles(db as Parameters<typeof findBriefArticles>[0], { query, k: 8 });
      const sources = articles.map((a) => a.title);
      if (miss) return { query, sources, status: miss, text: null, error: null };
      const r = await synthesizeBrief(query, articles, swap.fetch, now);
      return r.ok
        ? { query, sources, status: r.status, text: r.text, error: null }
        : { query, sources, status: null, text: null, error: r.error };
    });
    return { rows, usage: swap.usage(), live_model: BRIEF_MODEL };
  }

  const { data, error } = await db
    .from("content")
    .select("id, title, body, tags")
    .lt("ingested_at", before)
    .order("ingested_at", { ascending: false })
    .order("id")
    // Scoring needs a company and a category, which about a third of stories have.
    .limit(task === "scores" ? STORIES * 6 : STORIES);
  if (error) throw new Error("Could not read stories");
  const stories = (data ?? []) as StoryRow[];

  if (task === "tags") {
    const rows = await mapLimited(stories, async (s) => {
      const { error: failed, ...tags } = await tagItemWithAIDetailed(s.title, s.body, custom, swap.fetch);
      return { id: s.id, title: s.title, tags, error: failed };
    });
    return { rows, usage: swap.usage(), live_model: LIVE_MODEL };
  }

  const scorable = stories.filter((s) => s.tags?.company?.length && s.tags?.category?.length).slice(0, STORIES);
  const lookup = await loadCompanyContext(db, scorable.map((s) => s.id));
  const rows = await mapLimited(scorable, async (s) => {
    const companyTags = s.tags?.company ?? [];
    const r = await scoreArticle(
      { title: s.title, body: s.body, companyTags, categories: s.tags?.category ?? [] },
      lookup.forArticle(s.id, companyTags),
      apiKey,
      { fetchImpl: swap.fetch }
    );
    return { id: s.id, title: s.title, scored: "scored" in r ? r.scored : null, error: "error" in r ? r.error : null };
  });
  return { rows, usage: swap.usage(), live_model: LIVE_MODEL };
}

/**
 * Admin check: run the live scoring, tagging and brief prompts on another
 * Gemini model, over the same stored stories, so a model change can be judged
 * before it ships. Read-only: nothing is written.
 *
 * The live functions are called as they are. Only their fetch is swapped, by
 * one that sends the request to the chosen model and counts time and tokens.
 */
import { BRIEF_MODEL, BriefSearchError, findBriefArticles, synthesizeBrief } from "./brief";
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
/** Briefs have no limit of their own, and one stuck call would lose the whole run. */
const CALL_TIMEOUT_MS = 60_000;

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

/** What happened to one model call. Shown on its row. */
export interface CallInfo {
  /** Time to the full answer or the failure, or so far when still running. */
  ms: number;
  finished: boolean;
  /** Google's finish reason: STOP is a whole answer, MAX_TOKENS a cut-off one. */
  finish_reason: string | null;
  /** Answered with no text. The live tagger reads that as "no tags", not as a failure. */
  empty: boolean;
}

export interface Usage {
  calls: number;
  /** Calls with no full answer: timed out, connection lost, or still running. Their time counts too. */
  unfinished: number;
  cut_off: number;
  empty: number;
  /** Answers without token counts; the totals leave them out. */
  without_usage: number;
  input_tokens: number;
  /** Includes the model's thinking. */
  output_tokens: number;
  median_ms: number;
  max_ms: number;
  /** Google's first error message, when a call was refused. */
  first_error: string | null;
}

/**
 * Sends the live requests to `model` and records each call. The live model's
 * request goes out unchanged. A newer model's `generationConfig` is replaced:
 * a thinking level and a higher output limit, and no `temperature: 0`, which
 * Google advises against for them, so their answers can vary between runs.
 */
export function callsToModel(model: CompareModel, thinking: ThinkingLevel, apiKey: string, fetchImpl: typeof fetch = fetch) {
  const calls: { started: number; ended: number | null; finished: boolean; finish: string | null; empty: boolean }[] = [];
  const total = { input: 0, output: 0, withoutUsage: 0 };
  let firstError: string | null = null;
  const msOf = (c: (typeof calls)[number]) => (c.ended ?? Date.now()) - c.started;

  /** A fetch for one row, and what happened to its call. */
  function forRow() {
    let call: (typeof calls)[number] | null = null;
    const send: typeof fetch = async (url, init) => {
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
      const limit = AbortSignal.timeout(CALL_TIMEOUT_MS);
      const signal = init?.signal ? AbortSignal.any([init.signal, limit]) : limit;
      const mine: (typeof calls)[number] = { started: Date.now(), ended: null, finished: false, finish: null, empty: false };
      call = mine;
      calls.push(mine);
      let res: Response;
      let text: string;
      try {
        res = await fetchImpl(String(url).replace(/models\/[^:/]+:/, `models/${model}:`), { ...init, body, signal });
        text = await res.text();
        mine.finished = true;
      } finally {
        mine.ended = Date.now();
      }
      let data = null;
      try {
        data = JSON.parse(text);
      } catch {
        // Not JSON: passed on as null, which callers report as unreadable.
      }
      if (!res.ok) {
        firstError ??= `${res.status}: ${String(data?.error?.message ?? "no message").replaceAll(apiKey, "[key]").slice(0, 300)}`;
        return Response.json(data, { status: res.status });
      }
      const answer = data?.candidates?.[0];
      mine.finish = answer?.finishReason ?? null;
      mine.empty = !answer?.content?.parts?.[0]?.text;
      const used = data?.usageMetadata;
      if (!used) total.withoutUsage++;
      total.input += used?.promptTokenCount ?? 0;
      total.output += (used?.candidatesTokenCount ?? 0) + (used?.thoughtsTokenCount ?? 0);
      return Response.json(data);
    };
    const info = (): CallInfo | null =>
      call && { ms: msOf(call), finished: call.finished, finish_reason: call.finish, empty: call.empty };
    return { fetch: send, info };
  }

  const usage = (): Usage => {
    const sorted = calls.map(msOf).sort((a, b) => a - b);
    return {
      calls: calls.length,
      unfinished: calls.filter((c) => !c.finished).length,
      cut_off: calls.filter((c) => c.finish === "MAX_TOKENS").length,
      empty: calls.filter((c) => c.empty).length,
      without_usage: total.withoutUsage,
      input_tokens: total.input,
      output_tokens: total.output,
      median_ms: sorted[Math.floor(sorted.length / 2)] ?? 0,
      max_ms: sorted.at(-1) ?? 0,
      first_error: firstError,
    };
  };
  return { forRow, usage };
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
  /**
   * Scores and tags use the newest stories stored before this time, so runs
   * with the same value see the same ones. Briefs search again each run and
   * drop later stories; compare their source ids.
   */
  before: string;
  apiKey: string;
  custom?: CustomTaxonomy;
  fetchImpl?: typeof fetch;
}

export async function runModelComparison(db: ScoringDb, options: CompareOptions) {
  const { task, model, thinking, before, apiKey, custom, fetchImpl } = options;
  const calls = callsToModel(model, thinking, apiKey, fetchImpl);
  const result = <T>(rows: T[], warning: string | null = null) => ({
    task,
    model,
    thinking: model === LIVE_MODEL ? null : thinking,
    before,
    live_model: task === "briefs" ? BRIEF_MODEL : LIVE_MODEL,
    warning,
    usage: calls.usage(),
    rows,
  });

  if (task === "briefs") {
    const rows = await mapLimited(BRIEF_QUESTIONS, async (query) => {
      const found = await findBriefArticles(db as Parameters<typeof findBriefArticles>[0], { query, k: 8 }).catch((err) => {
        if (err instanceof BriefSearchError) return err;
        throw err;
      });
      if (found instanceof BriefSearchError) {
        return { query, sources: [], matched_by_meaning: false, status: null, text: null, error: found.message, call: null };
      }
      const articles = found.articles.filter((a) => !a.published_at || Date.parse(a.published_at) < Date.parse(before));
      const row = {
        query,
        sources: articles.map((a) => ({ id: a.id, title: a.title })),
        // False when the question could not be embedded and the newest stories were used instead.
        matched_by_meaning: found.articles.every((a) => typeof a.similarity === "number"),
      };
      if (articles.length === 0) return { ...row, status: found.miss ?? "no_match", text: null, error: null, call: null };
      const sender = calls.forRow();
      const r = await synthesizeBrief(query, articles, sender.fetch, new Date(before));
      return {
        ...row,
        status: r.ok ? r.status : null,
        text: r.ok ? r.text : null,
        error: r.ok ? null : r.error,
        call: sender.info(),
      };
    });
    return result(rows);
  }

  const { data, error } = await db
    .from("content")
    .select("id, title, body, tags")
    .lt("ingested_at", before)
    .order("ingested_at", { ascending: false })
    .order("id")
    // Scoring needs a company and a category, which only some stories have.
    .limit(task === "scores" ? STORIES * 6 : STORIES);
  if (error) throw new Error("Could not read stories");
  const stories = (data ?? []) as StoryRow[];

  if (task === "tags") {
    const rows = await mapLimited(stories, async (s) => {
      const sender = calls.forRow();
      const { error: failed, ...tags } = await tagItemWithAIDetailed(s.title, s.body, custom, sender.fetch);
      return { id: s.id, title: s.title, tags, error: failed, call: sender.info() };
    });
    return result(rows);
  }

  const scorable = stories.filter((s) => s.tags?.company?.length && s.tags?.category?.length).slice(0, STORIES);
  const lookup = await loadCompanyContext(db, scorable.map((s) => s.id));
  const rows = await mapLimited(scorable, async (s) => {
    const companyTags = s.tags?.company ?? [];
    const sender = calls.forRow();
    const r = await scoreArticle(
      { title: s.title, body: s.body, companyTags, categories: s.tags?.category ?? [] },
      lookup.forArticle(s.id, companyTags),
      apiKey,
      { fetchImpl: sender.fetch }
    );
    return {
      id: s.id,
      title: s.title,
      scored: "scored" in r ? r.scored : null,
      error: "error" in r ? r.error : null,
      call: sender.info(),
    };
  });
  return result(rows, lookup.failed ? "Company details could not be loaded, so stories were scored without them." : null);
}

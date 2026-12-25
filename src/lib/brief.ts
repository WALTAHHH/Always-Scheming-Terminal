/**
 * Brief synthesis shared by REST `/api/v1/brief` and the MCP `ast_brief` tool.
 *
 * A failure is returned as a failure, never as answer text. Before this, a
 * Gemini outage came back as a 200 brief reading "LLM error 503", which an
 * agent would pass on to its user as if it were the answer.
 */

import { generateEmbedding } from "./embeddings";
import { parseEmbedding } from "./origin-clusters";

export const BRIEF_MODEL = "gemini-2.5-flash-lite";

/**
 * What a brief came to, so an agent need not read the text to know (decision 037).
 * - answered: the sources answer the question.
 * - partly_answered: they answer part of it; the brief says what is missing.
 * - not_answered: the sources are close to the question but do not answer it.
 *   `closest` lists closer stories that a filter hid, when there are any.
 * - outside_dates: nothing since date_from, but `closest` lists earlier stories.
 * - outside_company: nothing tagged with `entity`, but `closest` lists stories without that filter.
 * - no_match: AST has nothing close to the question.
 */
export const BRIEF_STATUSES = ["answered", "partly_answered", "not_answered", "outside_dates", "outside_company", "no_match"] as const;
export type BriefStatus = (typeof BRIEF_STATUSES)[number];

/** Said without a model call. */
export const NO_MATCH_BRIEF =
  "AST covers gaming industry news and has nothing close to this question. If it is about games, try other words. If not, use another source.";

/** What the model says about its own answer. */
type SynthesisStatus = Extract<BriefStatus, "answered" | "partly_answered" | "not_answered">;

/** The model's first line is one of the three statuses; it is cut from the text, also when the answer follows on the same line. */
const STATUS_LINE = /^\W*(ANSWERED|PARTLY_ANSWERED|NOT_ANSWERED)\b[\s*_`.:]*/;

export type BriefSynthesis =
  | { ok: true; status: SynthesisStatus; text: string }
  | { ok: false; status: 502 | 503; error: string };

export interface BriefArticle {
  title: string;
  body: string | null;
  published_at?: string | null;
}

/** YYYY-MM-DD, or "date unknown". */
function day(iso: string | null | undefined): string {
  if (!iso) return "date unknown";
  const t = Date.parse(iso);
  return Number.isNaN(t) ? "date unknown" : new Date(t).toISOString().slice(0, 10);
}

/**
 * The model is told today's date and each article's publish date. Without
 * them it treated a May article as the latest news and answered "this month"
 * with items from months ago (ast_brief walkthrough, 2026-12-19).
 */
export function briefPrompt(query: string, articles: BriefArticle[], now: Date = new Date()): string {
  const ctx = articles
    .map((a, i) => `[${i + 1}] (published ${day(a.published_at)}) ${a.title}\n${a.body ? a.body.slice(0, 800) : "(no content)"}`)
    .join("\n\n");
  return `You are an investment analyst covering the gaming industry. Today is ${day(now.toISOString())}. Answer the query concisely (2-3 paragraphs) based only on the provided articles. Cite article numbers inline, e.g. [1].
- Give the date of each development you mention, and prefer the most recent articles when they disagree.
- If the query names a period ("this month", "last week", a quarter), use only articles published in that period. If none are, the articles do not answer it.
- Write one of these on the first line, alone:
  ANSWERED if the articles answer the query.
  PARTLY_ANSWERED if they answer one part of it but not another. Then answer that part and say what is missing.
  NOT_ANSWERED if they answer no part of it. Then do not guess: say in one or two sentences what is missing and what the closest articles do cover, with citations.

Query: ${query}

Articles:
${ctx}`;
}

export async function synthesizeBrief(
  query: string,
  articles: BriefArticle[],
  fetchImpl: typeof fetch = fetch,
  now: Date = new Date()
): Promise<BriefSynthesis> {
  const apiKey = process.env.GOOGLE_AI_API_KEY;
  if (!apiKey) return { ok: false, status: 503, error: "Briefs are unavailable right now: the language model is not configured." };

  let res: Response;
  try {
    res = await fetchImpl(
      `https://generativelanguage.googleapis.com/v1beta/models/${BRIEF_MODEL}:generateContent?key=${apiKey}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contents: [{ parts: [{ text: briefPrompt(query, articles, now) }] }] }),
      }
    );
  } catch {
    return { ok: false, status: 502, error: "The language model could not be reached. Try again in a minute." };
  }
  if (!res.ok) {
    return { ok: false, status: 502, error: `The language model failed (HTTP ${res.status}). Try again in a minute.` };
  }
  const data = await res.json().catch(() => null);
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (typeof text !== "string" || text.trim() === "") {
    return { ok: false, status: 502, error: "The language model returned no answer. Try rephrasing the question." };
  }
  const line = text.match(STATUS_LINE);
  if (!line) return { ok: true, status: "answered", text };
  const status = line[1].toLowerCase() as SynthesisStatus;
  const rest = text.slice(line[0].length).trim();
  if (rest) return { ok: true, status, text: rest };
  if (status === "not_answered") return { ok: true, status, text: "The closest stories AST has do not answer this question." };
  return { ok: false, status: 502, error: "The language model returned no answer. Try rephrasing the question." };
}

// Minimal shape of the Supabase client used here, so typed and untyped clients both fit.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyClient = { from: (table: string) => any; rpc: any };

export interface RetrievedArticle extends BriefArticle {
  id: string;
  url: string | null;
  published_at: string | null;
  signal_type?: string | null;
  summary?: string | null;
  /** Cosine similarity to the question, 0 to 1; absent when it could not be measured. */
  similarity?: number;
  signals?: Array<{ signal_type: string | null; summary: string | null }>;
}

/** Lowercase letters and digits only, so "GTA VI: trailer!" and "GTA VI trailer" compare equal. */
function normalTitle(title: string): string {
  return title.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

/**
 * One entry per story, keeping the first (best ranked). match_content joins
 * signals, so an item with two signals came back twice, and the same story
 * syndicated by two sources has the same title.
 */
export function dedupeArticles<T extends { id: string; url: string | null; title: string }>(articles: T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const a of articles) {
    const keys = [`id:${a.id}`, a.url ? `url:${a.url}` : null, a.title ? `title:${normalTitle(a.title)}` : null].filter(
      (k): k is string => k !== null
    );
    if (keys.some((k) => seen.has(k))) continue;
    keys.forEach((k) => seen.add(k));
    out.push(a);
  }
  return out;
}

/**
 * Lowest similarity to the question a source may have. Vector search always
 * returns its nearest items, however far away they are, so briefs drew on
 * loosely related stories. Set from live questions; see decision 024.
 */
export const MIN_BRIEF_SIMILARITY = 0.58;

/**
 * Keeps the articles close enough to the question (cosine similarity of their
 * embeddings). The search result may already carry the number; otherwise the
 * stored embeddings are read. An article with no embedding is dropped, since
 * nothing says it is related. If the embeddings cannot be read, all are kept.
 */
async function keepRelevant(
  client: AnyClient,
  queryEmbedding: number[],
  articles: RetrievedArticle[]
): Promise<RetrievedArticle[]> {
  const closeEnough = (list: RetrievedArticle[]) => list.filter((a) => (a.similarity ?? -1) >= MIN_BRIEF_SIMILARITY);
  if (articles.every((a) => typeof a.similarity === "number")) return closeEnough(articles);
  const question = parseEmbedding(queryEmbedding);
  if (!question || articles.length === 0) return articles;
  const { data, error } = await client.from("content").select("id, embedding").in("id", articles.map((a) => a.id));
  if (error) {
    console.warn(`[brief] similarity not measured: ${error.message}`);
    return articles;
  }
  const similarity = new Map<string, number>();
  for (const row of (data ?? []) as Array<{ id: string; embedding: unknown }>) {
    const v = parseEmbedding(row.embedding);
    if (v && v.length === question.length) similarity.set(row.id, v.reduce((sum, x, i) => sum + x * question[i], 0));
  }
  return closeEnough(articles.map((a) => ({ ...a, similarity: similarity.get(a.id) })));
}

export interface BriefRetrieval {
  query: string;
  k: number;
  date_from?: string;
  entity?: string;
}

/** The story search failed twice. Not the same as finding nothing. */
export class BriefSearchError extends Error {}

const SEARCH_FAILED = "AST's story search did not answer in time. This says nothing about what AST covers. Try again in a minute.";

/**
 * Vector search first (match_content), tried twice, because a slow first try
 * loads what the second one needs. If both fail it throws: the newest items
 * are rarely close to the question, so falling back to them read as "AST has
 * nothing on this". An empty result falls back to the newest items, limited
 * to the entity's tagged items when an entity is given. An entity with no
 * tagged items returns nothing rather than unrelated news. Articles too far
 * from the question are dropped, so there can be fewer than k, or none.
 */
async function searchArticles(
  client: AnyClient,
  embedding: number[],
  { k, date_from, entity }: Omit<BriefRetrieval, "query">
): Promise<RetrievedArticle[]> {
  const embedded = embedding.length === 1536;
  if (embedded) {
    const search = () =>
      client.rpc("match_content", {
        query_embedding: embedding,
        // Read extra rows: duplicates are dropped below.
        match_limit: k * 3,
        date_from: date_from ?? null,
        entity_value: entity ?? null,
      });
    let { data, error } = await search();
    if (error) {
      console.warn(`[brief] search failed, trying again: ${error.message}`);
      ({ data, error } = await search());
    }
    if (error) {
      console.error(`[brief] search failed twice: ${error.message}`);
      throw new BriefSearchError(SEARCH_FAILED);
    }
    if (data && data.length > 0) {
      return keepRelevant(client, embedding, dedupeArticles(data as RetrievedArticle[]).slice(0, k));
    }
  }

  let contentIds: string[] | undefined;
  if (entity) {
    const { data: tagMatches } = await client
      .from("content_tags")
      .select("content_id")
      .eq("dimension", "company")
      .eq("value", entity)
      .limit(100);
    contentIds = ((tagMatches ?? []) as Array<{ content_id: string | null }>)
      .map((t) => t.content_id)
      .filter((id): id is string => !!id);
    if (contentIds.length === 0) return [];
  }

  let q = client
    .from("content")
    .select("id, title, body, url, published_at, signals (signal_type, summary)")
    .order("published_at", { ascending: false })
    .limit(k * 3);
  if (date_from) q = q.gte("published_at", date_from);
  if (contentIds) q = q.in("id", contentIds);
  const { data } = await q;
  const newest = dedupeArticles((data ?? []) as RetrievedArticle[]).slice(0, k);
  return embedded ? keepRelevant(client, embedding, newest) : newest;
}

/** How many stories to point at when a filter hid them. */
const CLOSEST_STORIES = 3;

export interface BriefFindings {
  /** What the brief is written from. */
  articles: RetrievedArticle[];
  /** Why there are none, when there are none. */
  miss: Exclude<BriefStatus, SynthesisStatus> | null;
  /** The stories a filter hid, closest first. */
  closest: RetrievedArticle[];
  /** The embedded question, for another search. */
  embedding: number[];
}

/**
 * Finds the articles for a brief. With none, looks again without the date and
 * then without the company, to tell "AST has it, but your filter hid it" from
 * "AST does not cover this". The question is embedded once. Throws
 * BriefSearchError when the search itself fails.
 */
export async function findBriefArticles(client: AnyClient, retrieval: BriefRetrieval): Promise<BriefFindings> {
  const { query, date_from, entity } = retrieval;
  const embedding = await generateEmbedding(query);
  const articles = await searchArticles(client, embedding, retrieval);
  if (articles.length > 0) return { articles, miss: null, closest: [], embedding };
  // Without an embedding, a wider search would only give the newest items.
  if (embedding.length === 1536) {
    if (date_from) {
      const closest = await searchArticles(client, embedding, { k: CLOSEST_STORIES, entity });
      if (closest.length > 0) return { articles, miss: "outside_dates", closest, embedding };
    }
    if (entity) {
      const closest = await searchArticles(client, embedding, { k: CLOSEST_STORIES, date_from });
      if (closest.length > 0) return { articles, miss: "outside_company", closest, embedding };
    }
  }
  return { articles, miss: "no_match", closest: [], embedding };
}

/**
 * For a question the sources did not answer: stories a filter hid that are
 * closer to it than any source. A question about Ubisoft asked with
 * entity=Nintendo finds a Nintendo story that answers nothing.
 */
async function closerWithoutFilters(client: AnyClient, { articles, embedding }: BriefFindings, { date_from, entity }: BriefRetrieval) {
  if ((!date_from && !entity) || embedding.length !== 1536) return [];
  const best = Math.max(...articles.map((a) => a.similarity ?? 1));
  // The answer stands without these, so a failed search only leaves them out.
  const wider = await searchArticles(client, embedding, { k: CLOSEST_STORIES }).catch(() => []);
  return wider.filter((a) => (a.similarity ?? 0) > best);
}

const storyList = (articles: RetrievedArticle[]) => articles.map((a) => `"${a.title}" (${day(a.published_at)})`).join("; ");

/** The brief's text when nothing was found: what AST does have, and what to change. */
export function missText({ miss, closest }: Pick<BriefFindings, "miss" | "closest">, { date_from, entity }: BriefRetrieval): string {
  const list = storyList(closest);
  const about = entity ? ` for "${entity}"` : "";
  if (miss === "outside_dates") {
    return `AST has nothing on this${about} since ${day(date_from)}, but it has earlier stories. The closest: ${list}. Ask again with an earlier date_from for a brief on them.`;
  }
  if (miss === "outside_company") {
    return `AST has nothing on this${about}, but it has stories without that filter. The closest: ${list}. Ask again without entity, or check the name with ast_get_company or /api/v1/entities.`;
  }
  return NO_MATCH_BRIEF;
}

/** The whole answer, same over REST and MCP. */
export async function answerBrief(client: AnyClient, retrieval: BriefRetrieval) {
  let found: BriefFindings;
  try {
    found = await findBriefArticles(client, retrieval);
  } catch (err) {
    if (err instanceof BriefSearchError) return { ok: false as const, status: 503 as const, error: err.message };
    throw err;
  }
  const synthesis: BriefSynthesis | { ok: true; status: BriefStatus; text: string } = found.miss
    ? { ok: true, status: found.miss, text: missText(found, retrieval) }
    : await synthesizeBrief(retrieval.query, found.articles);
  if (!synthesis.ok) return synthesis;
  let { closest } = found;
  let brief = synthesis.text;
  if (synthesis.status === "not_answered") {
    closest = await closerWithoutFilters(client, found, retrieval);
    if (closest.length > 0) {
      const filters = [retrieval.date_from && "date_from", retrieval.entity && "entity"].filter(Boolean).join(" and ");
      brief += `\n\nWithout ${filters}, AST has closer stories: ${storyList(closest)}. Ask again without ${filters.includes(" and ") ? "them" : "it"} for a brief on them.`;
    }
  }
  return {
    ok: true as const,
    answer: {
      status: synthesis.status,
      brief,
      sources: briefSources(found.articles),
      closest: briefSources(closest),
      model: BRIEF_MODEL,
    },
  };
}

/** Source list returned beside a brief, same fields over REST and MCP. */
export function briefSources(articles: RetrievedArticle[]) {
  return articles.map((a) => ({
    id: a.id,
    title: a.title,
    url: a.url,
    published_at: a.published_at,
    /** How close the source is to the question, 0 to 1. */
    similarity: a.similarity === undefined ? null : Math.round(a.similarity * 1000) / 1000,
    signal_type: a.signals?.[0]?.signal_type ?? a.signal_type ?? null,
    summary: a.signals?.[0]?.summary ?? a.summary ?? null,
  }));
}

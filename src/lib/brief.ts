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

/** Answer when retrieval found nothing: said plainly, and no model call is spent. */
export const NO_SOURCES_BRIEF =
  "AST has no items that match this question. Try a broader question, an earlier date_from, or check the company name with ast_get_company or /api/v1/entities.";

export type BriefSynthesis =
  | { ok: true; text: string }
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
- If the query names a period ("this month", "last week", a quarter), use only articles published in that period. If none are, say so instead of answering from older articles.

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
  if (articles.length === 0) return { ok: true, text: NO_SOURCES_BRIEF };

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
  return { ok: true, text };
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
 * loosely related stories. Set from 15 live questions; see decision 024.
 */
export const MIN_BRIEF_SIMILARITY = 0.57;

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

/**
 * Vector search first (match_content); falls back to the newest items, limited
 * to the entity's tagged items when an entity is given. An entity with no
 * tagged items returns nothing rather than unrelated news. Articles too far
 * from the question are dropped, so there can be fewer than k, or none.
 */
export async function retrieveBriefArticles(
  client: AnyClient,
  { query, k, date_from, entity }: BriefRetrieval
): Promise<RetrievedArticle[]> {
  const embedding = await generateEmbedding(query);
  const embedded = embedding.length === 1536;
  if (embedded) {
    const { data, error } = await client.rpc("match_content", {
      query_embedding: embedding,
      // Read extra rows: duplicates are dropped below.
      match_limit: k * 3,
      date_from: date_from ?? null,
      entity_value: entity ?? null,
    });
    if (!error && data && data.length > 0) {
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

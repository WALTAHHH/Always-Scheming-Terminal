/**
 * Brief synthesis shared by REST `/api/v1/brief` and the MCP `ast_brief` tool.
 *
 * A failure is returned as a failure, never as answer text. Before this, a
 * Gemini outage came back as a 200 brief reading "LLM error 503", which an
 * agent would pass on to its user as if it were the answer.
 */

import { generateEmbedding } from "./embeddings";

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
}

export function briefPrompt(query: string, articles: BriefArticle[]): string {
  const ctx = articles
    .map((a, i) => `[${i + 1}] ${a.title}\n${a.body ? a.body.slice(0, 800) : "(no content)"}`)
    .join("\n\n");
  return `You are an investment analyst covering the gaming industry. Answer the query concisely (2-3 paragraphs) based only on the provided articles. Cite article numbers inline, e.g. [1].

Query: ${query}

Articles:
${ctx}`;
}

export async function synthesizeBrief(
  query: string,
  articles: BriefArticle[],
  fetchImpl: typeof fetch = fetch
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
        body: JSON.stringify({ contents: [{ parts: [{ text: briefPrompt(query, articles) }] }] }),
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
  signals?: Array<{ signal_type: string | null; summary: string | null }>;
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
 * tagged items returns nothing rather than unrelated news.
 */
export async function retrieveBriefArticles(
  client: AnyClient,
  { query, k, date_from, entity }: BriefRetrieval
): Promise<RetrievedArticle[]> {
  const embedding = await generateEmbedding(query);
  if (embedding.length === 1536) {
    const { data, error } = await client.rpc("match_content", {
      query_embedding: embedding,
      match_limit: k,
      date_from: date_from ?? null,
      entity_value: entity ?? null,
    });
    if (!error && data && data.length > 0) return data as RetrievedArticle[];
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
    .limit(k);
  if (date_from) q = q.gte("published_at", date_from);
  if (contentIds) q = q.in("id", contentIds);
  const { data } = await q;
  return (data ?? []) as RetrievedArticle[];
}

/** Source list returned beside a brief, same fields over REST and MCP. */
export function briefSources(articles: RetrievedArticle[]) {
  return articles.map((a) => ({
    id: a.id,
    title: a.title,
    url: a.url,
    published_at: a.published_at,
    signal_type: a.signals?.[0]?.signal_type ?? a.signal_type ?? null,
    summary: a.signals?.[0]?.summary ?? a.summary ?? null,
  }));
}

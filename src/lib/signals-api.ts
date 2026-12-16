/**
 * Shared shaping for signal results, used by the REST endpoint
 * (/api/v1/signals) and the HTTP MCP tool (ast_get_signals), so agents and
 * the app see the same fields: the extractor's reasoning, the relevance
 * ratings behind the score (rubric v2, decision 010) and how many signals
 * were merged into each story.
 */
import { clusterItems } from "./cluster";
import { sortSignalsByEventDate } from "./signals";
import type { FeedItem } from "./database.types";
import type { RelevanceFactors } from "./signal-prompt";

/** The select both callers use. `reasoning` and `factors` come from the stored extractor output. */
export const SIGNAL_SELECT = `
      id, signal_type, summary, investment_relevance_score, created_at,
      reasoning:raw_llm_output->>reasoning,
      factors:raw_llm_output->factors,
      content:content_id (
        id, title, url, published_at,
        content_tags (value, dimension, entity_id)
      )
    `;

export interface ApiSignal {
  id: string;
  signal_type: string;
  summary: string;
  investment_relevance_score: number;
  /** One-sentence explanation of the score, when stored. */
  reasoning: string | null;
  /** The ratings the score is computed from; null for signals scored before rubric v2. */
  relevance_factors: RelevanceFactors | null;
  companies: string[];
  title: string;
  url: string;
  published_at: string | null;
  created_at: string;
  /** Signals on the same story merged into this one (1 = only this report). */
  report_count: number;
}

interface RawTag {
  value: string;
  dimension: string;
  entity_id: string | null;
}

/** A row as returned by SIGNAL_SELECT. */
export interface RawSignalRow {
  id: string;
  signal_type: string;
  summary: string;
  investment_relevance_score: number;
  created_at: string;
  reasoning?: unknown;
  factors?: unknown;
  content?: { id?: string; title?: string | null; url?: string | null; published_at?: string | null; content_tags?: RawTag[] | null } | null;
}

function readFactors(v: unknown): RelevanceFactors | null {
  if (!v || typeof v !== "object") return null;
  const f = v as Record<string, unknown>;
  if (typeof f.listed_impact !== "number" || typeof f.scale !== "number" || typeof f.certainty !== "number") return null;
  const format = f.format;
  if (format !== "news" && format !== "roundup" && format !== "commentary") return null;
  return { listed_impact: f.listed_impact, scale: f.scale, certainty: f.certainty, format };
}

export interface ShapeOptions {
  company?: string | null;
  since?: string | null;
  until?: string | null;
}

/**
 * Map raw rows to API signals, filter, merge same-story signals (title
 * clustering within 72h, keeping the highest-scoring one) and order newest
 * first by event date.
 */
export function shapeSignals(rows: RawSignalRow[], { company, since, until }: ShapeOptions = {}): ApiSignal[] {
  let mapped = rows.map((s) => ({
    id: s.id,
    content_id: s.content?.id ?? s.id,
    signal_type: s.signal_type,
    summary: s.summary,
    investment_relevance_score: s.investment_relevance_score,
    reasoning: typeof s.reasoning === "string" ? s.reasoning : null,
    relevance_factors: readFactors(s.factors),
    companies: (s.content?.content_tags ?? [])
      .filter((t) => t.dimension === "company" && t.entity_id !== null)
      .map((t) => t.value),
    title: s.content?.title || "",
    url: s.content?.url || "",
    published_at: s.content?.published_at || null,
    created_at: s.created_at,
  }));

  if (company) {
    const needle = company.toLowerCase();
    mapped = mapped.filter((s) => s.companies.some((c) => c.toLowerCase().includes(needle)));
  }
  if (since) mapped = mapped.filter((s) => s.published_at && new Date(s.published_at) >= new Date(since));
  if (until) mapped = mapped.filter((s) => s.published_at && new Date(s.published_at) <= new Date(until));

  // One signal per article: keep the highest score.
  const byContent = new Map<string, (typeof mapped)[number]>();
  for (const s of mapped) {
    const existing = byContent.get(s.content_id);
    if (!existing || s.investment_relevance_score > existing.investment_relevance_score) byContent.set(s.content_id, s);
  }

  // Cluster articles by title similarity (expects newest first).
  const items = Array.from(byContent.values())
    .map((s) => ({ id: s.content_id, title: s.title, published_at: s.published_at }) as unknown as FeedItem)
    .sort((a, b) => new Date(b.published_at || 0).getTime() - new Date(a.published_at || 0).getTime());

  const merged = clusterItems(items).map((cluster) => {
    const candidates = [cluster.lead, ...cluster.related]
      .map((item) => byContent.get(item.id))
      .filter((s): s is NonNullable<typeof s> => s != null);
    const best = candidates.reduce((top, s) => (s.investment_relevance_score > top.investment_relevance_score ? s : top));
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { content_id, ...rest } = best;
    return { ...rest, report_count: candidates.length };
  });

  return sortSignalsByEventDate(merged);
}

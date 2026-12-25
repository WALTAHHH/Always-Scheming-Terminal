/**
 * Shared shaping for signal results, used by the REST endpoint
 * (/api/v1/signals) and the HTTP MCP tool (ast_get_signals), so agents and
 * the app see the same fields: the extractor's reasoning, the relevance
 * ratings behind the score (rubric v2, decision 010) and how many signals
 * were merged into each story.
 */
import { clusterItems } from "./cluster";
import { sortSignalsByEventDate } from "./signals";
import { isStoreDeal } from "./store-deal";
import type { FeedItem } from "./database.types";
import type { RelevanceFactors } from "./signal-prompt";

/** The select both callers use. `reasoning` and `factors` come from the stored extractor output. */
export const SIGNAL_SELECT = `
      id, signal_type, summary, investment_relevance_score, created_at,
      reasoning:raw_llm_output->>reasoning,
      factors:raw_llm_output->factors,
      content:content_id (
        id, title, url, published_at, origin_cluster_id,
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
  /**
   * Reports on the same story (1 = only this one): the stored items linked to
   * it when story sizes were loaded, otherwise the signals merged into it.
   */
  report_count: number;
  /** Every signal merged into this one, itself included. Only with `withMerged`, so never in API answers. */
  merged?: { created_at: string; score: number }[];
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
  content?: { id?: string; title?: string | null; url?: string | null; published_at?: string | null; origin_cluster_id?: string | null; content_tags?: RawTag[] | null } | null;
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
  since?: string | null;
  until?: string | null;
  /** From loadStorySizes: how many stored items report each story. */
  storySizes?: Map<string, number>;
  withMerged?: boolean;
}

/** The story an article belongs to: its first report, or itself. */
function storyId(row: RawSignalRow): string {
  return row.content?.origin_cluster_id ?? row.content?.id ?? row.id;
}

const STORY_IDS_PER_READ = 100;

/**
 * Counts the stored items on each signal's story. Most repeat reports never
 * become signals (extraction skips a repeat), so counting signals alone would
 * miss them. If the read fails the map is empty and signals are still returned.
 */
export async function loadStorySizes(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: any,
  rows: RawSignalRow[]
): Promise<Map<string, number>> {
  const ids = [...new Set(rows.filter((r) => r.content?.id).map(storyId))];
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += STORY_IDS_PER_READ) chunks.push(ids.slice(i, i + STORY_IDS_PER_READ));
  const reads = await Promise.all(
    chunks.map((chunk) => db.from("content").select("origin_cluster_id").in("origin_cluster_id", chunk))
  );
  const sizes = new Map(ids.map((id) => [id, 1]));
  for (const { data, error } of reads) {
    if (error) {
      console.warn(`[signals] story sizes not loaded: ${error.message}`);
      return new Map();
    }
    for (const { origin_cluster_id: id } of data ?? []) sizes.set(id, (sizes.get(id) ?? 1) + 1);
  }
  return sizes;
}

/**
 * Map raw rows to API signals, drop store deals, filter, merge same-story signals (linked to the
 * same first report by origin_cluster_id, or alike titles within 72h; the
 * highest-scoring one is kept) and order newest first by event date.
 */
export function shapeSignals(rows: RawSignalRow[], { since, until, storySizes, withMerged }: ShapeOptions = {}): ApiSignal[] {
  let mapped = rows.filter((s) => !isStoreDeal(s.content?.title ?? "")).map((s) => ({
    id: s.id,
    content_id: s.content?.id ?? s.id,
    story_id: storyId(s),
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

  // Titles alone miss a story retold in other words, so title clusters that
  // share a first report are joined.
  const groups: Array<{ stories: Set<string>; signals: typeof mapped }> = [];
  for (const cluster of clusterItems(items)) {
    const signals = [cluster.lead, ...cluster.related].map((item) => byContent.get(item.id)!);
    const group = { stories: new Set(signals.map((s) => s.story_id)), signals };
    for (let i = groups.length - 1; i >= 0; i--) {
      if (![...groups[i].stories].some((id) => group.stories.has(id))) continue;
      const [other] = groups.splice(i, 1);
      other.stories.forEach((id) => group.stories.add(id));
      group.signals.push(...other.signals);
    }
    groups.push(group);
  }

  const merged = groups.map(({ stories, signals }) => {
    const best = signals.reduce((top, s) => (s.investment_relevance_score > top.investment_relevance_score ? s : top));
    const reports = [...stories].reduce((sum, id) => sum + (storySizes?.get(id) ?? 0), 0);
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { content_id, story_id, ...rest } = best;
    const shaped: ApiSignal = { ...rest, report_count: Math.max(signals.length, reports) };
    if (withMerged) shaped.merged = signals.map((s) => ({ created_at: s.created_at, score: s.investment_relevance_score }));
    return shaped;
  });

  return sortSignalsByEventDate(merged);
}

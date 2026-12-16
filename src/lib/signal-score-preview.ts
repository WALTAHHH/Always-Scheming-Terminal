/**
 * Admin preview: re-score recent signals with the v2 rubric prompt and return
 * old and new scores side by side. Read-only: nothing is written.
 */
import { clusterItems } from "./cluster";
import type { RelevanceFactors } from "./signal-prompt";
import { loadCompanyContext, scoreArticle, type ScoringDb } from "./signal-scoring";
import type { FeedItem } from "./database.types";

export const PREVIEW_LIMIT = 50;
const CONCURRENCY = 5;

export interface PreviewRow {
  signal_id: string;
  title: string;
  url: string | null;
  signal_type: string;
  old_score: number;
  new_score: number | null;
  new_type: string | null;
  new_reasoning: string | null;
  factors: RelevanceFactors | null;
  /** Signals on the same story, merged the way the public Signals list merges them. */
  report_count: number;
  error: string | null;
}

interface SignalRow {
  id: string;
  content_id: string;
  signal_type: string;
  investment_relevance_score: number;
  content: { title: string | null; body: string | null; url: string | null; published_at: string | null; tags: Record<string, string[]> | null } | null;
}

export interface PreviewResult {
  rows: PreviewRow[];
  /** Set when company context could not be loaded; scores then lack it. */
  warning: string | null;
}

export type PreviewDb = ScoringDb;

export async function runScorePreview(
  db: PreviewDb,
  apiKey: string,
  { limit = PREVIEW_LIMIT, fetchImpl = fetch }: { limit?: number; fetchImpl?: typeof fetch } = {}
): Promise<PreviewResult> {
  const { data, error } = await db
    .from("signals")
    .select("id, content_id, signal_type, investment_relevance_score, content:content_id (title, body, url, published_at, tags)")
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error("Could not read signals");
  const allSignals = (data ?? []) as SignalRow[];

  // Merge signals on the same story (same title clustering as /api/v1/signals),
  // so each story is scored once and shown once.
  const byId = new Map(allSignals.map((s) => [s.id, s]));
  // clusterItems expects newest first by published_at, as /api/v1/signals sorts.
  const time = (s: SignalRow) => (s.content?.published_at ? new Date(s.content.published_at).getTime() : 0);
  const clusters = clusterItems(
    [...allSignals].sort((a, b) => time(b) - time(a)).map((s) => ({ id: s.id, title: s.content?.title ?? "", published_at: s.content?.published_at ?? null }) as unknown as FeedItem)
  );
  const reportCount = new Map<string, number>();
  const signals: SignalRow[] = clusters.map((c) => {
    const members = [c.lead, ...c.related].map((m) => byId.get(m.id)!).filter(Boolean);
    const best = members.reduce((a, b) => (b.investment_relevance_score > a.investment_relevance_score ? b : a));
    reportCount.set(best.id, members.length);
    return best;
  });

  const lookup = await loadCompanyContext(db, signals.map((s) => s.content_id).filter(Boolean));
  const warning = lookup.failed ? "Company details could not be loaded, so stories were scored without them." : null;

  const rows: PreviewRow[] = new Array(signals.length);
  let next = 0;
  async function worker() {
    while (next < signals.length) {
      const i = next++;
      const s = signals[i];
      const tags = s.content?.tags ?? {};
      const title = s.content?.title ?? "";
      const companyTags = tags.company ?? [];
      const r = await scoreArticle(
        { title, body: s.content?.body ?? null, companyTags, categories: tags.category ?? [] },
        lookup.forArticle(s.content_id, companyTags),
        apiKey,
        { timeoutMs: 15_000, fetchImpl }
      );
      const parsed = "scored" in r ? r.scored : null;
      rows[i] = {
        signal_id: s.id,
        title: s.content?.title ?? "(no title)",
        url: s.content?.url ?? null,
        signal_type: s.signal_type,
        old_score: s.investment_relevance_score,
        new_score: parsed ? parsed.investment_relevance_score : null,
        new_type: parsed ? parsed.signal_type : null,
        new_reasoning: parsed ? parsed.reasoning : null,
        factors: parsed ? parsed.factors : null,
        report_count: reportCount.get(s.id) ?? 1,
        error: "error" in r ? r.error : null,
      };
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, signals.length) }, worker));
  return { rows, warning };
}

/**
 * Admin preview: re-score recent signals with the v2 rubric prompt and return
 * old and new scores side by side. Read-only: nothing is written.
 */
import { clusterItems } from "./cluster";
import {
  buildSignalPrompt,
  parseScoredSignal,
  withRoundupBackstop,
  type CompanyContext,
  type RelevanceFactors,
} from "./signal-prompt";
import type { FeedItem } from "./database.types";

export const PREVIEW_LIMIT = 50;
const CONCURRENCY = 5;
const GEMINI_URL =
  "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-lite:generateContent";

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

interface EntityRow {
  canonical_name: string;
  is_public: boolean | null;
  market_cap_b: number | null;
  segment: string | null;
}

interface TagRow {
  content_id: string;
  value: string;
  entity: EntityRow | null;
}

export interface PreviewResult {
  rows: PreviewRow[];
  /** Set when company context could not be loaded; scores then lack it. */
  warning: string | null;
}

/** Minimal query surface used here, so tests can pass a stub. */
export interface PreviewDb {
  from(table: string): any; // eslint-disable-line @typescript-eslint/no-explicit-any
}

async function scoreOne(prompt: string, apiKey: string, fetchImpl: typeof fetch) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const res = await fetchImpl(GEMINI_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0, maxOutputTokens: 400 },
      }),
      signal: controller.signal,
    });
    if (!res.ok) return { error: `Gemini ${res.status}` };
    const data = await res.json();
    const parsed = parseScoredSignal(data?.candidates?.[0]?.content?.parts?.[0]?.text);
    return parsed ? { parsed } : { error: "Unreadable reply" };
  } catch (err) {
    return { error: (err as Error).name === "AbortError" ? "Timed out" : "Request failed" };
  } finally {
    clearTimeout(timer);
  }
}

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

  // Company context comes from resolved company tags (entity_id set by ingest
  // through aliases), so "Blizzard" in a story still finds Activision Blizzard.
  const resolved = new Map<string, { contexts: CompanyContext[]; rawValues: Set<string> }>();
  let warning: string | null = null;
  const contentIds = signals.map((s) => s.content_id).filter(Boolean);
  if (contentIds.length) {
    const { data: tagRows, error: tagError } = await db
      .from("content_tags")
      .select("content_id, value, entity:entities (canonical_name, is_public, market_cap_b, segment)")
      .in("content_id", contentIds)
      .eq("dimension", "company")
      .not("entity_id", "is", null);
    if (tagError) {
      warning = "Company details could not be loaded, so stories were scored without them.";
    } else {
      for (const t of (tagRows ?? []) as TagRow[]) {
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

  const rows: PreviewRow[] = new Array(signals.length);
  let next = 0;
  async function worker() {
    while (next < signals.length) {
      const i = next++;
      const s = signals[i];
      const tags = s.content?.tags ?? {};
      const entry = resolved.get(s.content_id);
      const known = entry?.contexts ?? [];
      const unresolved = (tags.company ?? [])
        .filter((n) => !entry?.rawValues.has(n) && !known.some((c) => c.name === n))
        .map((n) => ({ name: n, isPublic: null, marketCapB: null, segment: null }));
      const companies = [...known, ...unresolved];
      const prompt = buildSignalPrompt({
        title: s.content?.title ?? "",
        body: s.content?.body ?? null,
        companies,
        categories: tags.category ?? [],
      });
      const r = await scoreOne(prompt, apiKey, fetchImpl);
      const parsed = "parsed" in r && r.parsed ? withRoundupBackstop(r.parsed, s.content?.title ?? "") : null;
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
        error: "error" in r ? (r.error ?? null) : null,
      };
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, signals.length) }, worker));
  return { rows, warning };
}

import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { requireAdmin } from "@/lib/admin-auth";

export const runtime = "nodejs";

function getServiceRoleClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } }
  );
}

function computeCandidates(tag: string, entities: Array<{id: string, canonical_name: string}>): string[] {
  const scored = new Map<string, number>();
  const tagLower = tag.toLowerCase();
  const tagWords = tagLower.split(/\s+/).filter(w => w.length > 0);
  for (const ent of entities) {
    const canonical = ent.canonical_name;
    const canonicalLower = canonical.toLowerCase();
    let score = 0;
    // Case-insensitive containment
    if (tagLower.includes(canonicalLower) || canonicalLower.includes(tagLower)) {
      score += 2;
    }
    // Word overlap
    const canonicalWords = canonicalLower.split(/\s+/).filter(w => w.length > 0);
    const overlap = tagWords.filter(w => canonicalWords.includes(w)).length;
    score += overlap;
    if (score > 0) {
      // Dedupe by canonical_name. Keep highest score per canonical name
      const existing = scored.get(canonical);
      if (!existing || score > existing) {
        scored.set(canonical, score);
      }
    }
  }
  // Sort descending by score, keep top 2
  return Array.from(scored.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 2)
    .map(([name]) => name);
}

const PAGE_SIZE = 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const SERIES_DAYS = 14;
const DIMENSIONS = ["company", "platform", "category", "theme"];

type QueryResult<T> = { data: T[] | null; count?: number | null; error: unknown };

/** Exact row count of a head-only query. */
async function countRows(label: string, query: PromiseLike<QueryResult<unknown>>): Promise<number> {
  const { count, error } = await query;
  if (error) {
    console.error(`Pipeline query failed: ${label}`, error);
    throw error;
  }
  return count ?? 0;
}

/**
 * Every row of a query. PostgREST returns at most 1000 rows a request, so the
 * first page also asks for the exact count and the rest load side by side.
 * `makeQuery` must select with `{ count: "exact" }` and order by a unique key.
 */
async function fetchAllRows<T>(
  label: string,
  makeQuery: (from: number, to: number) => PromiseLike<QueryResult<T>>
): Promise<T[]> {
  const load = async (page: number) => {
    const res = await makeQuery(page * PAGE_SIZE, (page + 1) * PAGE_SIZE - 1);
    if (res.error) {
      console.error(`Pipeline query failed: ${label}`, res.error);
      throw res.error;
    }
    return res;
  };
  const first = await load(0);
  const pages = Math.ceil((first.count ?? 0) / PAGE_SIZE);
  const rest = await Promise.all(Array.from({ length: Math.max(pages - 1, 0) }, (_, i) => load(i + 1)));
  return [first, ...rest].flatMap((res) => res.data ?? []);
}

/** How often each value occurs, most frequent first. */
function tally(values: string[]): [string, number][] {
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1]);
}

/** Timestamps counted per UTC day for the last 14 days, empty days included. */
function perDay(timestamps: string[], now: number): { date: string; count: number }[] {
  const counts = new Map(tally(timestamps.map((ts) => ts.split("T")[0])));
  return Array.from({ length: SERIES_DAYS }, (_, i) => {
    const date = new Date(now - (SERIES_DAYS - 1 - i) * DAY_MS).toISOString().split("T")[0];
    return { date, count: counts.get(date) ?? 0 };
  });
}

const percent = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : 0);

export async function GET() {
  const auth = await requireAdmin();
  if (auth instanceof NextResponse) return auth;

  const db = getServiceRoleClient();
  const now = Date.now();
  const since = new Date(now - SERIES_DAYS * DAY_MS).toISOString();
  const head = { count: "exact", head: true } as const;
  const exact = { count: "exact" } as const;

  try {
    // These do not depend on each other, so they run at the same time. One
    // after another they took about 3 seconds on the live site.
    const [total, tagged, dimensionCounts, signals, unresolved, entities, recentArticles] = await Promise.all([
      countRows("total articles", db.from("content").select("id", head)),
      countRows("tagged articles", db.from("content").select("id", head).neq("tags", "{}").not("tags", "is", null)),
      Promise.all(
        DIMENSIONS.map((dimension) =>
          countRows(`${dimension} tags`, db.from("content_tags").select("content_id", head).eq("dimension", dimension))
        )
      ),
      fetchAllRows<{ signal_type: string; created_at: string }>("signals", (from, to) =>
        db
          .from("signals")
          .select("signal_type, created_at", exact)
          .order("created_at", { ascending: false })
          .order("id")
          .range(from, to)
      ),
      fetchAllRows<{ value: string }>("unresolved company tags", (from, to) =>
        db
          .from("content_tags")
          .select("value", exact)
          .eq("dimension", "company")
          .is("entity_id", null)
          .order("content_id")
          .order("value")
          .range(from, to)
      ),
      fetchAllRows<{ id: string; canonical_name: string }>("entities", (from, to) =>
        db.from("entities").select("id, canonical_name", exact).order("canonical_name").order("id").range(from, to)
      ),
      fetchAllRows<{ ingested_at: string }>("recent articles", (from, to) =>
        db
          .from("content")
          .select("ingested_at", exact)
          .gte("ingested_at", since)
          .order("ingested_at")
          .order("id")
          .range(from, to)
      ),
    ]);

    const companyTags = dimensionCounts[DIMENSIONS.indexOf("company")];
    const resolved = Math.max(companyTags - unresolved.length, 0);

    return NextResponse.json({
      articles: { total, tagged, taggedPct: percent(tagged, total) },
      tagsByDimension: DIMENSIONS.map((dimension, i) => ({ dimension, count: dimensionCounts[i] }))
        .filter((d) => d.count > 0)
        .sort((a, b) => b.count - a.count),
      signals: {
        total: signals.length,
        byType: tally(signals.map((s) => s.signal_type)).map(([signal_type, count]) => ({ signal_type, count })),
        lastCreatedAt: signals[0]?.created_at ?? null,
      },
      // Not wired up yet: always zero.
      importanceGate: { cleared: 0, clearedNoSignal: 0 },
      entityResolution: {
        total: companyTags,
        resolved,
        resolvedPct: percent(resolved, companyTags),
        topUnresolved: tally(unresolved.map((row) => row.value))
          .slice(0, 10)
          .map(([value, count]) => ({ value, count, candidates: computeCandidates(value, entities) })),
      },
      articleTimeSeries: perDay(recentArticles.map((row) => row.ingested_at), now),
      signalTimeSeries: perDay(signals.map((row) => row.created_at), now),
    });
  } catch (error) {
    const msg = error instanceof Error ? error.message : JSON.stringify(error);
    console.error("Pipeline stats error:", msg, error);
    return NextResponse.json(
      { error: "Failed to fetch pipeline stats", detail: msg },
      { status: 500 }
    );
  }
}

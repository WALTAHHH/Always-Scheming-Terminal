/**
 * "What is new since my last run?", for agents that run on a schedule
 * (decision 038). Used by GET /api/v1/new-stories and the MCP tool
 * ast_get_new_stories.
 *
 * AST keeps no record of who read what. Each answer carries a cursor, the
 * place in arrival order where it stopped, and the caller sends it back next
 * time. Arrival order (`ingested_at`, then id) is used because an article can
 * reach AST days after it was published.
 */
import { recentCutoff } from "./api-limits";
import { parseIsoDate, type ParamResult } from "./api-params";
import { loadStorySizes, type RawSignalRow } from "./signals-api";
import { isStoreDeal } from "./store-deal";

/**
 * Items wait this long before they are reported. Tags, story grouping and
 * signals are added after an item is stored, and the cursor never goes back for
 * an item it has passed. Signal extraction is scheduled an hour after ingest,
 * and Vercel starts each at any time within its hour, so it can begin up to two
 * hours after an item is stored and then runs up to three batches (decision 060).
 */
export const SETTLE_MINUTES = 135;
/** How far back an answer goes when the caller names no starting point. */
export const DEFAULT_HOURS = 24;
export const DEFAULT_STORIES = 25;
export const MAX_STORIES = 100;

const ITEMS_PER_READ = 500;
const IDS_PER_READ = 100;
const FIRST_ID = "00000000-0000-0000-0000-000000000000";
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
/** Only date characters, because the value goes into a PostgREST filter. */
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T[\d:.]+(Z|[+-]\d{2}:\d{2})$/;

/** A place in arrival order: just after the item with this id, stored at this time. */
export interface Position {
  at: string;
  id: string;
}

export function encodePosition(p: Position): string {
  return Buffer.from(JSON.stringify({ a: p.at, i: p.id }), "utf8").toString("base64url");
}

/** Where to start: the cursor from the last answer, a date, or the default. */
export function parseStart(
  { cursor, since }: { cursor?: string | null; since?: string | null },
  now: Date = new Date()
): ParamResult<Position> {
  if (cursor) {
    try {
      const { a, i } = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
      if (typeof a === "string" && TIMESTAMP.test(a) && !Number.isNaN(Date.parse(a)) && typeof i === "string" && UUID.test(i)) {
        return { ok: true, value: { at: a, id: i } };
      }
    } catch {
      // fall through
    }
    return { ok: false, error: "cursor is not valid. Pass the cursor value from your last answer unchanged." };
  }
  if (since) {
    const date = parseIsoDate("since", since);
    if (!date.ok) return date;
    return { ok: true, value: { at: new Date(since).toISOString(), id: FIRST_ID } };
  }
  return { ok: true, value: { at: new Date(now.getTime() - DEFAULT_HOURS * 3_600_000).toISOString(), id: FIRST_ID } };
}

interface ItemRow {
  id: string;
  title: string;
  url: string;
  published_at: string | null;
  ingested_at: string;
  importance_score: number | null;
  origin_cluster_id: string | null;
  sources?: { name: string } | null;
  content_tags?: Array<{ dimension: string; value: string }> | null;
  signals?: Array<{ signal_type: string; summary: string; investment_relevance_score: number }> | null;
}

export interface NewStory {
  story_id: string;
  title: string;
  url: string;
  source: string | null;
  published_at: string | null;
  companies: string[];
  themes: string[];
  importance_score: number | null;
  /** The strongest signal on the story, or null. */
  signal: { signal_type: string; summary: string; investment_relevance_score: number } | null;
  /** Reports of the story AST holds, this one included. */
  report_count: number;
  /** The other reports that are new too. */
  other_reports: Array<{ title: string; url: string; source: string | null }>;
}

export interface NewStories {
  stories: NewStory[];
  count: number;
  /** New reports of stories that arrived before the starting point. */
  repeats_left_out: number;
  /** More is waiting: call again now with `cursor`. */
  has_more: boolean;
  /** Send this back next time. */
  cursor: string;
  since: string;
}

export interface NewStoriesOptions {
  start: Position;
  limit: number;
  entityId?: string | null;
  theme?: string | null;
  /** The caller has no key of their own: recent stories only. */
  recentOnly?: boolean;
}

const storyOf = (item: Pick<ItemRow, "id" | "origin_cluster_id">) => item.origin_cluster_id ?? item.id;

const chunk = <T,>(list: T[], size: number): T[][] =>
  Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

export async function findNewStories(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: any,
  { start: asked, limit, entityId, theme, recentOnly = false }: NewStoriesOptions,
  now: Date = new Date()
): Promise<{ result: NewStories; shortened: boolean }> {
  const cutoff = recentCutoff(now);
  const shortened = recentOnly && Date.parse(asked.at) < Date.parse(cutoff);
  const start: Position = shortened ? { at: cutoff, id: FIRST_ID } : asked;
  const settled = new Date(now.getTime() - SETTLE_MINUTES * 60_000).toISOString();

  // Inner-joined embeds keep only items with the company or theme.
  const embeds = [
    entityId ? "company_tag:content_tags!inner(entity_id)" : "",
    theme ? "theme_tag:content_tags!inner(dimension, value)" : "",
  ];
  const read = (columns: string) => {
    let q = db.from("content").select([columns, ...embeds].filter(Boolean).join(", "));
    if (entityId) q = q.eq("company_tag.entity_id", entityId);
    if (theme) q = q.eq("theme_tag.dimension", "theme").eq("theme_tag.value", theme);
    if (recentOnly) q = q.gte("published_at", cutoff);
    return q;
  };
  const side = (op: "gt" | "lt") =>
    `ingested_at.${op}."${start.at}",and(ingested_at.eq."${start.at}",id.${op}.${start.id})`;

  const { data, error } = await read(
    "id, title, url, published_at, ingested_at, importance_score, origin_cluster_id, sources(name), content_tags(dimension, value), signals(signal_type, summary, investment_relevance_score)"
  )
    .or(side("gt"))
    .lte("ingested_at", settled)
    .order("ingested_at", { ascending: true })
    .order("id", { ascending: true })
    .limit(ITEMS_PER_READ);
  if (error) throw new Error(error.message);
  const items = (data ?? []) as ItemRow[];

  // Stories the caller could already have: an item on them that passes the
  // same filters arrived before the starting point.
  const known = new Set<string>();
  const reads = await Promise.all(
    chunk([...new Set(items.map(storyOf))], IDS_PER_READ).flatMap((ids) =>
      ["id", "origin_cluster_id"].map((column) => read("id, origin_cluster_id").in(column, ids).or(side("lt")))
    )
  );
  for (const r of reads) {
    if (r.error) throw new Error(r.error.message);
    for (const row of (r.data ?? []) as ItemRow[]) known.add(storyOf(row));
  }

  // Stop just before the first story over the limit, so the next call starts
  // with it. Later reports of a story sent here then count as repeats.
  const groups = new Map<string, ItemRow[]>();
  let repeats = 0;
  let last = start;
  let has_more = items.length === ITEMS_PER_READ;
  for (const item of items) {
    const story = storyOf(item);
    if (known.has(story)) repeats++;
    else if (groups.has(story)) groups.get(story)!.push(item);
    else if (groups.size < limit) groups.set(story, [item]);
    else {
      has_more = true;
      break;
    }
    last = { at: item.ingested_at, id: item.id };
  }

  const leads = [...groups.values()].map(([lead]) => lead);
  const sizes = await loadStorySizes(
    db,
    leads.map((lead) => ({ id: lead.id, content: { id: lead.id, origin_cluster_id: lead.origin_cluster_id } }) as RawSignalRow)
  );

  const stories = [...groups].map(([story_id, reports]): NewStory => {
    // The first report published leads; the others are listed under it.
    const [lead, ...others] = [...reports].sort((a, b) => Date.parse(a.published_at ?? a.ingested_at) - Date.parse(b.published_at ?? b.ingested_at));
    const tags = (dimension: string) => [
      ...new Set(reports.flatMap((r) => r.content_tags ?? []).filter((t) => t.dimension === dimension).map((t) => t.value)),
    ];
    const signal = reports
      .flatMap((r) => (isStoreDeal(r.title ?? "") ? [] : r.signals ?? []))
      .sort((a, b) => b.investment_relevance_score - a.investment_relevance_score)[0];
    const scores = reports.flatMap((r) => (r.importance_score === null ? [] : [r.importance_score]));
    return {
      story_id,
      title: lead.title,
      url: lead.url,
      source: lead.sources?.name ?? null,
      published_at: lead.published_at,
      companies: tags("company"),
      themes: tags("theme"),
      importance_score: scores.length > 0 ? Math.max(...scores) : null,
      signal: signal ?? null,
      report_count: Math.max(reports.length, sizes.get(story_id) ?? 0),
      other_reports: others.map((r) => ({ title: r.title, url: r.url, source: r.sources?.name ?? null })),
    };
  });

  return {
    result: { stories, count: stories.length, repeats_left_out: repeats, has_more, cursor: encodePosition(last), since: start.at },
    shortened,
  };
}

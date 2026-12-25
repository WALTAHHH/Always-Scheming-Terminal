/**
 * Company watch: one verdict for each company a person follows, either what
 * changed or "nothing material" (decision 034).
 *
 * The kind of event decides what is material, not the relevance score alone:
 * a film trailer can score higher than a game being shut down.
 */
import { groupByStory } from "@/lib/cluster";
import type { FeedItem } from "@/lib/database.types";
import { isMissingTable } from "@/lib/earnings-comparisons";
import { isMissingOwnershipTable } from "@/lib/ownership-server";
import { loadStorySizes, shapeSignals, SIGNAL_SELECT, type RawSignalRow } from "@/lib/signals-api";

const DAY = 86_400_000;
/** Collection runs once a day; past this, a quiet company was not checked. */
export const STALE_AFTER_HOURS = 28;
/** Product and platform news needs this score. The other kinds always count. */
export const PRODUCT_MIN_SCORE = 0.65;
/** A material event with this score is serious: worth an email the next morning (decision 045). */
export const SERIOUS_MIN_SCORE = 0.65;
const ALWAYS_MATERIAL = new Set(["acquisition", "fundraising", "earnings", "layoffs", "leadership", "regulatory", "macro"]);
/** Shutdowns have no signal type yet and arrive as product news. */
const SHUTDOWN = /\b(shut(s|ting)? down|shutdown|ceas(e|es|ing) operations)\b/i;

const PAGE = 1000;
const IDS_PER_READ = 100;

export interface WatchStory {
  id: string;
  title: string;
  url: string;
  source: string | null;
  published_at: string | null;
}

export interface WatchChange {
  id: string;
  /** A signal type, or "shutdown" or "comparison". */
  kind: string;
  title: string;
  why: string | null;
  /** Null for an earnings comparison, which is read in the company panel. */
  url: string | null;
  source: string | null;
  date: string | null;
  reports: number;
  /** The owned company it is about, when the followed one is not tagged itself. */
  via: string | null;
  /** When AST first held a serious report of it, or null when it is not serious. */
  seriousSince: string | null;
}

export interface WatchedCompany {
  id: string;
  name: string;
  ticker: string | null;
  changes: WatchChange[];
  /** The other stories collected about it, one entry a story. */
  stories: WatchStory[];
}

export interface WatchReport {
  since: string;
  until: string;
  /** When a source was last read successfully. */
  lastChecked: string | null;
  /** True when that is too long ago to call a company quiet. */
  stale: boolean;
  sources: { total: number; failing: number };
  changed: WatchedCompany[];
  quiet: WatchedCompany[];
}

interface Entity {
  id: string;
  canonical_name: string;
  ticker: string | null;
}

type Item = FeedItem & { content_tags: { entity_id: string }[] };

export function changeKind(signal: { signal_type: string; summary: string; title: string }): string {
  const product = signal.signal_type === "product_launch" || signal.signal_type === "platform_change";
  return product && SHUTDOWN.test(`${signal.title} ${signal.summary}`) ? "shutdown" : signal.signal_type;
}

export function isMaterial(signal: { signal_type: string; summary: string; title: string; score: number }): boolean {
  const kind = changeKind(signal);
  return kind === "shutdown" || ALWAYS_MATERIAL.has(kind) || signal.score >= PRODUCT_MIN_SCORE;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;

function rows<T>(what: string, { data, error }: { data: unknown; error: { message: string } | null }): T[] {
  if (error) throw new Error(`${what}: ${error.message}`);
  return (data ?? []) as T[];
}

function chunks<T>(list: T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += IDS_PER_READ) out.push(list.slice(i, i + IDS_PER_READ));
  return out;
}

interface Control {
  owner_id: string;
  owned_id: string;
}

/** Every current controlling stake: a small table, read whole so that depth costs no extra trips. */
async function loadControls(db: Db): Promise<Control[]> {
  const all: Control[] = [];
  for (let from = 0; ; from += PAGE) {
    const answer = await db
      .from("entity_ownership")
      .select("owner_id, owned_id")
      .eq("role", "controlling")
      .is("until", null)
      .order("owner_id")
      .order("owned_id")
      .range(from, from + PAGE - 1);
    if (isMissingOwnershipTable(answer.error)) return [];
    const page = rows<Control>("ownership", answer);
    all.push(...page);
    if (page.length < PAGE) return all;
  }
}

/**
 * Maps each company to the followed company it counts for: itself, or the one
 * that controls it. A followed studio keeps its own news, so its owner does
 * not repeat it.
 */
function groupCompanies(watched: string[], controls: Control[]): Map<string, string> {
  const groupOf = new Map(watched.map((id) => [id, id]));
  let level = new Set(watched);
  while (level.size) {
    const next = new Set<string>();
    for (const { owner_id, owned_id } of controls) {
      if (!level.has(owner_id) || groupOf.has(owned_id)) continue;
      groupOf.set(owned_id, groupOf.get(owner_id)!);
      next.add(owned_id);
    }
    level = next;
  }
  return groupOf;
}

async function loadItems(db: Db, entityIds: string[], since: string): Promise<Item[]> {
  const byId = new Map<string, Item>();
  for (const ids of chunks(entityIds)) {
    for (let from = 0; ; from += PAGE) {
      const page = rows<Item>(
        "stories",
        await db
          .from("content")
          .select("id, title, url, published_at, ingested_at, origin_cluster_id, sources!inner(name, active), content_tags!inner(entity_id)")
          .eq("sources.active", true)
          .eq("content_tags.dimension", "company")
          .in("content_tags.entity_id", ids)
          .or(`published_at.gte.${since},and(published_at.is.null,ingested_at.gte.${since})`)
          .order("published_at", { ascending: false, nullsFirst: false })
          .order("id")
          .range(from, from + PAGE - 1)
      );
      for (const item of page) {
        const seen = byId.get(item.id);
        if (seen) seen.content_tags.push(...item.content_tags);
        else byId.set(item.id, item);
      }
      if (page.length < PAGE) break;
    }
  }
  return [...byId.values()];
}

async function loadSignals(db: Db, contentIds: string[]): Promise<RawSignalRow[]> {
  const reads = await Promise.all(
    chunks(contentIds).map((ids) => db.from("signals").select(SIGNAL_SELECT).in("content_id", ids))
  );
  return reads.flatMap((r) => rows<RawSignalRow>("signals", r));
}

interface ComparisonRow {
  id: string;
  ticker: string;
  document: string;
  earlier_period: string;
  later_period: string;
  published_at: string;
}

async function loadComparisons(db: Db, tickers: string[], since: string): Promise<ComparisonRow[]> {
  if (!tickers.length) return [];
  const answer = await db
    .from("earnings_comparisons")
    .select("id, ticker, document, earlier_period, later_period, published_at")
    .in("ticker", tickers)
    .gte("published_at", since);
  if (answer.error && isMissingTable(answer.error)) return [];
  return rows<ComparisonRow>("earnings comparisons", answer);
}

/** Throws when a read fails, so a failure can never look like a quiet week. */
export async function loadWatchReport(db: Db, userId: string, days: number, now: number = Date.now()): Promise<WatchReport> {
  const since = new Date(now - days * DAY).toISOString();
  const [watchlist, sourceRows, controls] = await Promise.all([
    db.from("watchlists").select("entity_id").eq("user_id", userId),
    db.from("sources").select("last_success_at, consecutive_errors").eq("active", true),
    loadControls(db),
  ]);
  const watchedIds = rows<{ entity_id: string }>("watchlist", watchlist).map((w) => w.entity_id);
  const sources = rows<{ last_success_at: string | null; consecutive_errors: number | null }>("sources", sourceRows);

  const lastSuccess = Math.max(0, ...sources.map((s) => Date.parse(s.last_success_at ?? "") || 0));
  const report: WatchReport = {
    since,
    until: new Date(now).toISOString(),
    lastChecked: lastSuccess ? new Date(lastSuccess).toISOString() : null,
    stale: now - lastSuccess > STALE_AFTER_HOURS * 3_600_000,
    sources: { total: sources.length, failing: sources.filter((s) => (s.consecutive_errors ?? 0) > 0).length },
    changed: [],
    quiet: [],
  };
  if (!watchedIds.length) return report;

  const groupOf = groupCompanies(watchedIds, controls);
  const entityIds = [...groupOf.keys()];
  const [entityReads, items] = await Promise.all([
    Promise.all(chunks(entityIds).map((ids) => db.from("entities").select("id, canonical_name, ticker").in("id", ids))),
    loadItems(db, entityIds, since),
  ]);
  const entities = new Map(entityReads.flatMap((r) => rows<Entity>("companies", r)).map((e) => [e.id, e]));
  const watched = watchedIds.flatMap((id) => entities.get(id) ?? []);

  const [signalRows, comparisons] = await Promise.all([
    loadSignals(db, items.map((i) => i.id)),
    loadComparisons(db, watched.flatMap((e) => e.ticker ?? []), since),
  ]);
  const material = signalRows.filter((s) =>
    isMaterial({ signal_type: s.signal_type, summary: s.summary, title: s.content?.title ?? "", score: s.investment_relevance_score })
  );
  const storySizes = await loadStorySizes(db, material);

  const ranked = watched.map((entity) => {
    const own = items.filter((i) => i.content_tags.some((t) => groupOf.get(t.entity_id) === entity.id));
    const byUrl = new Map(own.map((i) => [i.url, i]));
    const ownIds = new Set(own.map((i) => i.id));
    const mine = material.filter((s) => s.content?.id && ownIds.has(s.content.id));

    const signals = shapeSignals(mine, { storySizes, withMerged: true }).sort((a, b) => b.investment_relevance_score - a.investment_relevance_score);
    const changes = signals.map((s): WatchChange => {
      const item = byUrl.get(s.url);
      const tags = (item?.content_tags ?? []).filter((t) => groupOf.get(t.entity_id) === entity.id);
      const serious = (s.merged ?? []).filter((m) => m.score >= SERIOUS_MIN_SCORE).map((m) => m.created_at);
      const direct = tags.some((t) => t.entity_id === entity.id);
      return {
        id: s.id,
        kind: changeKind(s),
        title: s.summary,
        why: s.reasoning,
        url: s.url,
        source: item?.sources?.name ?? null,
        date: s.published_at,
        reports: s.report_count,
        via: direct || !tags.length ? null : (entities.get(tags[0].entity_id)?.canonical_name ?? null),
        seriousSince: serious.sort((a, b) => Date.parse(a) - Date.parse(b))[0] ?? null,
      };
    });
    for (const c of comparisons.filter((row) => row.ticker === entity.ticker)) {
      changes.push({
        id: c.id,
        kind: "comparison",
        title: `What changed in the ${c.later_period} ${c.document}`,
        why: `Compared with ${c.earlier_period}. Open the company to read it.`,
        url: null,
        source: null,
        date: c.published_at,
        reports: 1,
        via: null,
        seriousSince: null,
      });
    }

    const reported = new Set(mine.map((s) => s.content?.origin_cluster_id ?? s.content?.id));
    const stories = groupByStory(own)
      .filter(({ lead }) => !reported.has(lead.origin_cluster_id ?? lead.id))
      .map(({ lead }) => ({
        id: lead.id,
        title: lead.title,
        url: lead.url,
        source: lead.sources?.name ?? null,
        published_at: lead.published_at,
      }));
    const company: WatchedCompany = { id: entity.id, name: entity.canonical_name, ticker: entity.ticker, changes, stories };
    return { company, top: signals[0]?.investment_relevance_score ?? 0 };
  });

  ranked.sort((a, b) => b.top - a.top || a.company.name.localeCompare(b.company.name));
  for (const { company } of ranked) (company.changes.length ? report.changed : report.quiet).push(company);
  return report;
}

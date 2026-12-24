/**
 * One company's signals and headlines for the company drawer.
 *
 * Read by the company's id, over everything stored, so a short alias ("U" for
 * Unity) cannot pull in other companies' stories and an older headline is not
 * missed because the feed page had not loaded it.
 */
import { clusterItems, groupByStory } from "@/lib/cluster";
import type { FeedItem } from "@/lib/database.types";
import { FEED_ITEM_SELECT } from "@/lib/feed-columns";
import { rankSignal } from "@/lib/signal-brief";
import { loadStorySizes, shapeSignals, SIGNAL_SELECT, type ApiSignal, type RawSignalRow } from "@/lib/signals-api";

export const SIGNALS_SHOWN = 3;
export const SIGNAL_DAYS = 30;
export const STORIES_SENT = 20;
/**
 * Items read per company: enough for STORIES_SENT stories with repeat reports.
 * Signals come from these too, so a very busy company's window can be shorter
 * than SIGNAL_DAYS; ranking favours the newest anyway.
 */
const ITEMS_READ = 60;
const MIN_RELEVANCE = 0.3;

export interface CompanyStory {
  id: string;
  title: string;
  url: string;
  published_at: string | null;
  source: string | null;
  /** Reports of this story among the items read. */
  reports: number;
}

export type CompanySignal = Pick<
  ApiSignal,
  "id" | "signal_type" | "summary" | "reasoning" | "url" | "published_at" | "report_count"
>;

export interface CompanyNews {
  signals: CompanySignal[];
  stories: CompanyStory[];
}

/** Throws when a read fails, so the drawer can say so instead of "no coverage". */
export async function loadCompanyNews(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: any,
  entityId: string,
  now: number = Date.now()
): Promise<CompanyNews> {
  const { data, error } = await db
    .from("content")
    .select(`${FEED_ITEM_SELECT}, content_tags!inner(entity_id)`)
    .eq("sources.active", true)
    .eq("content_tags.dimension", "company")
    .eq("content_tags.entity_id", entityId)
    .order("published_at", { ascending: false, nullsFirst: false })
    .limit(ITEMS_READ);
  if (error) throw new Error(`company stories: ${error.message}`);
  const items = (data ?? []) as FeedItem[];

  const since = now - SIGNAL_DAYS * 86_400_000;
  const recentIds = items.filter((i) => i.published_at && Date.parse(i.published_at) >= since).map((i) => i.id);
  const signals = recentIds.length ? await loadSignals(db, recentIds, now) : [];

  // A story shown as a signal is not repeated in the list below it, linked to
  // it or only alike in title (shapeSignals merges both).
  const signalUrls = new Set(signals.map((s) => s.url));
  const signalItems = items.filter((i) => signalUrls.has(i.url));
  const alike = (item: FeedItem) => signalItems.some((s) => clusterItems([s, item]).length === 1);
  const stories = groupByStory(items)
    .map(({ lead, related }) => ({ lead, all: [lead, ...related] }))
    .filter(({ all }) => !all.some((i) => signalUrls.has(i.url) || alike(i)))
    .slice(0, STORIES_SENT)
    .map(({ lead, all }) => ({
      id: lead.id,
      title: lead.title,
      url: lead.url,
      published_at: lead.published_at,
      source: lead.sources?.name ?? null,
      reports: all.length,
    }));
  return { signals, stories };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function loadSignals(db: any, contentIds: string[], now: number): Promise<CompanySignal[]> {
  const { data, error } = await db
    .from("signals")
    .select(SIGNAL_SELECT)
    .in("content_id", contentIds)
    .gte("investment_relevance_score", MIN_RELEVANCE);
  if (error) throw new Error(`company signals: ${error.message}`);
  const rows = (data ?? []) as RawSignalRow[];
  if (!rows.length) return [];
  const nobody = new Set<string>();
  return shapeSignals(rows, { storySizes: await loadStorySizes(db, rows) })
    .sort((a, b) => rankSignal(b, now, nobody) - rankSignal(a, now, nobody))
    .slice(0, SIGNALS_SHOWN)
    .map(({ id, signal_type, summary, reasoning, url, published_at, report_count }) => ({
      id, signal_type, summary, reasoning, url, published_at, report_count,
    }));
}

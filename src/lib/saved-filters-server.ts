/**
 * Server-side reads and writes for saved filter sets (migration 036), and
 * running one over recent feed items.
 *
 * The table is service-role only, so every function takes the owner's user id
 * and filters on it. Callers establish who the owner is: the session for
 * /api/user/saved-filters, the API key for /api/v1/saved-filters and MCP
 * (userIdFromKeyOwner: only keys a user made themselves have an account).
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { isValidUuid } from "@/lib/entity-validation";
import {
  buildCompanySegmentMap,
  matchesFilter,
  MAX_SAVED_FILTERS,
  toSavedFilter,
  type FilterState,
  type SavedFilter,
  type SavedFilterRow,
} from "@/lib/feed-filters";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = SupabaseClient<any, any, any>;

const SAVED_SELECT = "id, name, filters, created_at, updated_at";

export async function listSavedFilters(sb: Client, userId: string): Promise<SavedFilter[]> {
  // A non-uuid would fail Postgres' uuid cast; it owns nothing.
  if (!isValidUuid(userId)) return [];
  const { data, error } = await sb
    .from("saved_filters")
    .select(SAVED_SELECT)
    .eq("user_id", userId)
    .order("name", { ascending: true });
  if (error) throw new Error(error.message);
  return ((data ?? []) as SavedFilterRow[]).map(toSavedFilter);
}

/** One of the owner's saved sets, by id or by name (case-insensitive). */
export async function findSavedFilter(
  sb: Client,
  userId: string,
  idOrName: string
): Promise<SavedFilter | null> {
  const key = idOrName.trim();
  if (!key) return null;
  const all = await listSavedFilters(sb, userId);
  if (isValidUuid(key)) {
    const byId = all.find((f) => f.id === key);
    if (byId) return byId;
  }
  const lower = key.toLowerCase();
  return all.find((f) => f.name.toLowerCase() === lower) ?? null;
}

export type CreateResult =
  | { ok: true; filter: SavedFilter }
  | { ok: false; status: 409; code: "name_taken" | "limit_reached"; error: string };

export async function createSavedFilter(
  sb: Client,
  userId: string,
  name: string,
  filters: FilterState
): Promise<CreateResult> {
  const { count, error: countError } = await sb
    .from("saved_filters")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId);
  if (countError) throw new Error(countError.message);
  if ((count ?? 0) >= MAX_SAVED_FILTERS) {
    return {
      ok: false,
      status: 409,
      code: "limit_reached",
      error: `You can save up to ${MAX_SAVED_FILTERS} filter sets. Delete one first.`,
    };
  }

  const { data, error } = await sb
    .from("saved_filters")
    .insert({ user_id: userId, name, filters })
    .select(SAVED_SELECT)
    .single();
  if (error) {
    // saved_filters_user_name_key: one name per person, ignoring case.
    if (error.code === "23505") {
      return {
        ok: false,
        status: 409,
        code: "name_taken",
        error: `You already have a saved filter called "${name}". Pick another name.`,
      };
    }
    throw new Error(error.message);
  }
  return { ok: true, filter: toSavedFilter(data as SavedFilterRow) };
}

/** Deletes one of the owner's sets. Returns false when there was no such set. */
export async function deleteSavedFilter(sb: Client, userId: string, id: string): Promise<boolean> {
  const { data, error } = await sb
    .from("saved_filters")
    .delete()
    .eq("user_id", userId)
    .eq("id", id)
    .select("id");
  if (error) throw new Error(error.message);
  return (data ?? []).length > 0;
}

// ── Running a saved set ────────────────────────────────────────────────────

/** Rows read per request, and the most read for one run. */
const SCAN_PAGE = 500;
export const SCAN_MAX = 2000;

export interface RunOptions {
  limit: number;
  dateFrom?: string | null;
  dateTo?: string | null;
}

export interface SavedFilterMatch {
  id: string;
  title: string;
  url: string | null;
  source: string | null;
  published_at: string | null;
  importance_score: number | null;
  tags: Record<string, string[]>;
}

export interface RunResult {
  data: SavedFilterMatch[];
  count: number;
  /** Items read to find these matches, newest first. */
  scanned: number;
  /** True when every item in the date range was read; false when the scan stopped at `limit` matches or SCAN_MAX items. */
  scan_complete: boolean;
  /** Publish date of the oldest item read. */
  scanned_back_to: string | null;
}

type ScanRow = {
  id: string;
  title: string;
  url: string | null;
  body: string | null;
  published_at: string | null;
  importance_score: number | null;
  tags: unknown;
  sources: { name: string | null } | null;
};

async function loadCompanySegments(sb: Client): Promise<Map<string, string>> {
  const [aliasResult, entityResult] = await Promise.all([
    sb.from("entity_aliases").select("alias, entities!inner(canonical_name)"),
    sb.from("entities").select("canonical_name, segment"),
  ]);
  if (aliasResult.error) throw new Error(aliasResult.error.message);
  if (entityResult.error) throw new Error(entityResult.error.message);
  const aliases: Record<string, string> = {};
  for (const row of (aliasResult.data ?? []) as Array<{ alias: string; entities: { canonical_name?: string } | null }>) {
    const canonical = row.entities?.canonical_name;
    if (canonical) aliases[row.alias.toLowerCase()] = canonical;
  }
  const segments: Record<string, string> = {};
  for (const row of (entityResult.data ?? []) as Array<{ canonical_name: string | null; segment: string | null }>) {
    if (row.canonical_name && row.segment) segments[row.canonical_name] = row.segment;
  }
  return buildCompanySegmentMap(aliases, segments);
}

/**
 * The newest feed items that match a filter set, as the feed would show them:
 * active sources only, the same match rule (matchesFilter), newest first.
 *
 * The feed matches in the browser over the items it has loaded, so this reads
 * items newest first, in pages, and matches them in the same way, stopping at
 * `limit` matches or SCAN_MAX items. The result says how far back it read.
 */
export async function runSavedFilter(
  sb: Client,
  filters: FilterState,
  opts: RunOptions
): Promise<RunResult> {
  const companySegments = filters.segments.length > 0 ? await loadCompanySegments(sb) : undefined;

  const data: SavedFilterMatch[] = [];
  let scanned = 0;
  let oldest: string | null = null;
  let complete = false;

  while (scanned < SCAN_MAX && data.length < opts.limit) {
    let q = sb
      .from("content")
      .select("id, title, url, body, published_at, importance_score, tags, sources!inner(name, active)")
      .eq("sources.active", true)
      .order("published_at", { ascending: false, nullsFirst: false })
      .order("id", { ascending: false })
      .range(scanned, scanned + SCAN_PAGE - 1);
    if (opts.dateFrom) q = q.gte("published_at", opts.dateFrom);
    if (opts.dateTo) q = q.lte("published_at", opts.dateTo);
    const { data: rows, error } = await q;
    if (error) throw new Error(error.message);
    const page = (rows ?? []) as unknown as ScanRow[];

    let readWholePage = true;
    for (let i = 0; i < page.length; i++) {
      const row = page[i];
      scanned++;
      if (row.published_at) oldest = row.published_at;
      if (matchesFilter(row, filters, companySegments)) {
        data.push({
          id: row.id,
          title: row.title,
          url: row.url,
          source: row.sources?.name ?? null,
          published_at: row.published_at,
          importance_score: row.importance_score,
          tags: (row.tags as Record<string, string[]>) ?? {},
        });
        if (data.length >= opts.limit) {
          readWholePage = i === page.length - 1;
          break;
        }
      }
    }
    // A short page is the end of the range. It was read in full unless the
    // limit was reached before its last row.
    if (page.length < SCAN_PAGE) {
      complete = readWholePage;
      break;
    }
  }

  return { data, count: data.length, scanned, scan_complete: complete, scanned_back_to: oldest };
}

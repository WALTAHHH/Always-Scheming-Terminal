/**
 * The feed's filter set, how an item is matched against it, and the rules for
 * saved filter sets.
 *
 * Pure and shared by the browser (Feed, FilterBar) and the server (the saved
 * filter routes and MCP tools), so an agent running a saved filter gets the
 * same matches the person sees in the feed.
 */

export interface FilterState {
  sources: string[];
  categories: string[];
  platforms: string[];
  themes: string[];
  companies: string[];
  /** entities.segment values (see src/lib/segment-filter.ts). */
  segments: string[];
  search: string;
  mode: "and" | "or";
}

export const EMPTY_FILTERS: FilterState = {
  sources: [],
  categories: [],
  platforms: [],
  themes: [],
  companies: [],
  segments: [],
  search: "",
  mode: "or",
};

/** The list dimensions, in drawer order. */
export const FILTER_DIMENSIONS = [
  "sources",
  "categories",
  "platforms",
  "themes",
  "companies",
  "segments",
] as const;
export type FilterDimension = (typeof FILTER_DIMENSIONS)[number];

const DIMENSION_LABELS: Record<FilterDimension, string> = {
  sources: "Source",
  categories: "Category",
  platforms: "Platform",
  themes: "Theme",
  companies: "Company",
  segments: "Segment",
};

/** The fields of a feed item that matching reads. FeedItem satisfies it. */
export interface MatchableItem {
  title: string;
  body?: string | null;
  tags?: unknown;
  sources?: { name?: string | null } | null;
}

/**
 * Does an item pass the filters?
 *
 * Each selected value is one check. Mode "or" passes an item that meets any
 * check, mode "and" one that meets all. No checks passes everything.
 * companySegments maps a lowercased company tag to its entities.segment; the
 * segment checks are skipped until it is loaded.
 */
export function matchesFilter(
  item: MatchableItem,
  filters: FilterState,
  companySegments?: Map<string, string>
): boolean {
  const tags = (item.tags as Record<string, string[]>) || {};
  const sourceName = item.sources?.name || "";

  const checks: boolean[] = [];

  for (const s of filters.sources) {
    checks.push(sourceName === s);
  }

  const itemCats = tags.category || [];
  for (const c of filters.categories) {
    checks.push(itemCats.includes(c));
  }

  const itemPlats = tags.platform || [];
  for (const p of filters.platforms) {
    checks.push(itemPlats.includes(p));
  }

  const itemThemes = tags.theme || [];
  for (const t of filters.themes) {
    checks.push(itemThemes.includes(t));
  }

  const itemCompanies = tags.company || [];
  for (const c of filters.companies) {
    checks.push(itemCompanies.includes(c));
  }

  // Segment filter: an item matches a segment when any of its company tags
  // resolves (via the company→segment map) to that segment. Skipped entirely
  // when the map isn't loaded yet, so no constraint is applied until it is.
  if (filters.segments.length > 0 && companySegments && companySegments.size > 0) {
    const itemSegments = new Set<string>();
    for (const company of itemCompanies) {
      const segment = companySegments.get(company.toLowerCase());
      if (segment) itemSegments.add(segment);
    }
    for (const segment of filters.segments) {
      checks.push(itemSegments.has(segment));
    }
  }

  if (filters.search) {
    const q = filters.search.toLowerCase();
    checks.push(
      item.title.toLowerCase().includes(q) ||
        (item.body || "").toLowerCase().includes(q)
    );
  }

  if (checks.length === 0) return true;

  return filters.mode === "and"
    ? checks.every(Boolean)
    : checks.some(Boolean);
}

/**
 * Lowercased alias or canonical name → segment, from the maps that
 * /api/v1/entity-aliases returns (alias → canonical, canonical → segment).
 */
export function buildCompanySegmentMap(
  aliases: Record<string, string> | undefined,
  segments: Record<string, string> | undefined
): Map<string, string> {
  const map = new Map<string, string>();
  if (aliases) {
    for (const [aliasLower, canonical] of Object.entries(aliases)) {
      const segment = segments?.[canonical];
      if (segment) map.set(aliasLower, segment);
    }
  }
  if (segments) {
    for (const [canonical, segment] of Object.entries(segments)) {
      map.set(canonical.toLowerCase(), segment);
    }
  }
  return map;
}

// ── Saved filter sets ──────────────────────────────────────────────────────

export const MAX_SAVED_FILTERS = 20;
export const MAX_SAVED_FILTER_NAME = 60;
const MAX_VALUES_PER_DIMENSION = 50;
const MAX_VALUE_LENGTH = 120;
const MAX_SEARCH_LENGTH = 200;

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

/** A saved set's name: trimmed, inner whitespace collapsed, 1 to 60 characters. */
export function parseSavedFilterName(raw: unknown): Parsed<string> {
  if (typeof raw !== "string") return { ok: false, error: "name is required" };
  const name = raw.trim().replace(/\s+/g, " ");
  if (name.length === 0) return { ok: false, error: "name is required" };
  if (name.length > MAX_SAVED_FILTER_NAME) {
    return { ok: false, error: `name must be at most ${MAX_SAVED_FILTER_NAME} characters` };
  }
  return { ok: true, value: name };
}

/**
 * Check a filter set sent by a client and return it in canonical form: every
 * dimension present, values trimmed and deduplicated, search trimmed. Unknown
 * keys are refused so a typo is not saved as a filter that matches nothing.
 * An empty set is refused: saving it would just mean "everything".
 */
export function parseFilterState(raw: unknown): Parsed<FilterState> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "filters must be an object" };
  }
  const input = raw as Record<string, unknown>;
  const known = new Set<string>([...FILTER_DIMENSIONS, "search", "mode"]);
  for (const key of Object.keys(input)) {
    if (!known.has(key)) return { ok: false, error: `filters.${key} is not a filter` };
  }

  const out: FilterState = { ...EMPTY_FILTERS };
  for (const dim of FILTER_DIMENSIONS) {
    const value = input[dim];
    if (value === undefined) continue;
    if (!Array.isArray(value) || !value.every((v) => typeof v === "string")) {
      return { ok: false, error: `filters.${dim} must be a list of strings` };
    }
    const cleaned = Array.from(new Set((value as string[]).map((v) => v.trim()).filter(Boolean)));
    if (cleaned.length > MAX_VALUES_PER_DIMENSION) {
      return { ok: false, error: `filters.${dim} has more than ${MAX_VALUES_PER_DIMENSION} values` };
    }
    if (cleaned.some((v) => v.length > MAX_VALUE_LENGTH)) {
      return { ok: false, error: `filters.${dim} has a value over ${MAX_VALUE_LENGTH} characters` };
    }
    out[dim] = cleaned;
  }

  if (input.search !== undefined) {
    if (typeof input.search !== "string") return { ok: false, error: "filters.search must be a string" };
    const search = input.search.trim();
    if (search.length > MAX_SEARCH_LENGTH) {
      return { ok: false, error: `filters.search must be at most ${MAX_SEARCH_LENGTH} characters` };
    }
    out.search = search;
  }

  if (input.mode !== undefined) {
    if (input.mode !== "and" && input.mode !== "or") {
      return { ok: false, error: 'filters.mode must be "and" or "or"' };
    }
    out.mode = input.mode;
  }

  if (isEmptyFilters(out)) return { ok: false, error: "filters has nothing selected" };
  return { ok: true, value: out };
}

/** True when no value and no search is selected (mode alone does not count). */
export function isEmptyFilters(f: FilterState): boolean {
  return FILTER_DIMENSIONS.every((d) => f[d].length === 0) && f.search.trim() === "";
}

/**
 * Same selection, ignoring value order. Mode only matters once two or more
 * checks exist, so it is compared only then.
 */
export function sameFilters(a: FilterState, b: FilterState): boolean {
  for (const dim of FILTER_DIMENSIONS) {
    const x = new Set(a[dim]);
    const y = new Set(b[dim]);
    if (x.size !== y.size) return false;
    for (const v of x) if (!y.has(v)) return false;
  }
  if (a.search.trim() !== b.search.trim()) return false;
  const checks = FILTER_DIMENSIONS.reduce((n, d) => n + new Set(a[d]).size, 0) + (a.search.trim() ? 1 : 0);
  return checks < 2 || a.mode === b.mode;
}

/**
 * One line a person or an agent can read, e.g.
 * `Company: Tencent, Roblox · Theme: ai · matches any`.
 */
export function describeFilters(f: FilterState): string {
  const parts: string[] = [];
  for (const dim of FILTER_DIMENSIONS) {
    if (f[dim].length > 0) parts.push(`${DIMENSION_LABELS[dim]}: ${f[dim].join(", ")}`);
  }
  if (f.search.trim()) parts.push(`Search: "${f.search.trim()}"`);
  const checks = FILTER_DIMENSIONS.reduce((n, d) => n + f[d].length, 0) + (f.search.trim() ? 1 : 0);
  if (checks > 1) parts.push(f.mode === "and" ? "matches all" : "matches any");
  return parts.join(" · ");
}

/** A saved filter as the API returns it. */
export interface SavedFilter {
  id: string;
  name: string;
  filters: FilterState;
  description: string;
  created_at: string | null;
  updated_at: string | null;
}

export interface SavedFilterRow {
  id: string;
  name: string;
  filters: unknown;
  created_at: string | null;
  updated_at: string | null;
}

/**
 * A stored row in API shape. A row whose stored filters no longer parse (hand
 * edited in SQL) comes back as an empty set rather than breaking the list.
 */
export function toSavedFilter(row: SavedFilterRow): SavedFilter {
  const parsed = parseFilterState(row.filters);
  const filters = parsed.ok ? parsed.value : { ...EMPTY_FILTERS };
  return {
    id: row.id,
    name: row.name,
    filters,
    description: describeFilters(filters),
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

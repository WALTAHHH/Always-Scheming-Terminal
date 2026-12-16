/**
 * Segment filter constants and display-string mapping.
 *
 * `entities.segment` (the DB membership column, seeded by
 * supabase/migrations/011_seed_entities.sql) holds 8 short segment values.
 * `user_preferences.segments` stores the *display strings* the profile picker
 * shows ("Platform Holders & Big Tech", "Mobile-First / F2P Specialists", …).
 * Three of those eight display strings drift from the DB value, so a naive
 * string comparison silently drops 3 of 8 segments. This module is the single
 * place that maps a stored preference string to a real `entities.segment`
 * value, ignoring anything unknown/legacy.
 *
 * NOTE: this is intentionally a small local module. R2 (t_76c6bc93) introduces
 * the canonical `src/lib/segments.ts`; when it lands, re-home these constants
 * there and delete this file, keeping the 3 drift corrections below.
 */

/** The 8 distinct `entities.segment` values — the filter dimension's options. */
export const SEGMENT_LABELS = [
  "Platform Holders & Big Tech",
  "Major Western Publishers",
  "Major Asian Publishers",
  "Mobile-First / F2P",
  "PC/Console Studios & Indies",
  "Mid-Market / European Publishers",
  "Infrastructure / Middleware",
  "Investment / Holding",
] as const;

export type SegmentLabel = (typeof SEGMENT_LABELS)[number];

/**
 * Profile picker display string → `entities.segment` value. Identity for the
 * five strings that match the DB, corrected for the three that drift.
 */
const DISPLAY_TO_SEGMENT: Record<string, SegmentLabel> = {
  "Platform Holders & Big Tech": "Platform Holders & Big Tech",
  "Major Western Publishers": "Major Western Publishers",
  "Major Asian Publishers": "Major Asian Publishers",
  "Mobile-First / F2P Specialists": "Mobile-First / F2P",
  "PC/Console Studios & Indies": "PC/Console Studios & Indies",
  "Mid-Market / European Publishers": "Mid-Market / European Publishers",
  "Infrastructure / Middleware / Services": "Infrastructure / Middleware",
  "Investment / Holding / Corporate": "Investment / Holding",
};

/**
 * Resolve a single stored preference string to a real `entities.segment`
 * value, or null when it maps to nothing (unknown/legacy). A string that is
 * already a valid segment value is accepted as-is.
 */
export function segmentFromStoredString(stored: string): SegmentLabel | null {
  if ((SEGMENT_LABELS as readonly string[]).includes(stored)) {
    return stored as SegmentLabel;
  }
  return DISPLAY_TO_SEGMENT[stored] ?? null;
}

/**
 * Map an array of stored preference strings (from `user_preferences.segments`)
 * to the set of `entities.segment` values, dropping unknown/legacy strings and
 * de-duplicating. Non-array / non-string input yields [].
 */
export function mapStoredSegments(stored: unknown): SegmentLabel[] {
  if (!Array.isArray(stored)) return [];
  const out = new Set<SegmentLabel>();
  for (const value of stored) {
    if (typeof value !== "string") continue;
    const segment = segmentFromStoredString(value);
    if (segment) out.add(segment);
  }
  return Array.from(out);
}

/** sessionStorage key marking that the user cleared the default segment filter. */
export const SEGMENTS_DEFAULT_DISMISSED_KEY = "ast.segments-default-dismissed";

/** sessionStorage flag: the user cleared the profile-interests default this session. */
export const INTERESTS_DEFAULT_DISMISSED_KEY = "ast.interests-default-dismissed";

/**
 * URL query params that mean the user arrived with explicit filter state.
 * `seg` is included: a segment filter the user picked manually must not be
 * overwritten by the stored-segment default. The default itself writes `seg`
 * once applied, so on reload this also suppresses re-seeding while the filter
 * (and the URL param) persists.
 */
export const EXPLICIT_FILTER_PARAMS = [
  "source",
  "category",
  "platform",
  "theme",
  "company",
  "seg",
  "q",
  "mode",
] as const;

/** True when the given query params carry any explicit filter dimension. */
export function hasExplicitFilterParams(params: {
  has(key: string): boolean;
}): boolean {
  return EXPLICIT_FILTER_PARAMS.some((key) => params.has(key));
}

/**
 * Decide which `entities.segment` values the first-load default filter should
 * apply, given the user's stored preference strings and the two guards.
 *
 * Returns [] (apply nothing, show no chip) when:
 *   - the user arrived with explicit filter state (`hasExplicitFilter`), or
 *   - the user already cleared the default this session (`dismissed`), or
 *   - `storedSegments` is empty / contains no known segment.
 */
export function resolveDefaultSegments(opts: {
  storedSegments: unknown;
  hasExplicitFilter: boolean;
  dismissed: boolean;
}): SegmentLabel[] {
  if (opts.hasExplicitFilter || opts.dismissed) return [];
  return mapStoredSegments(opts.storedSegments);
}


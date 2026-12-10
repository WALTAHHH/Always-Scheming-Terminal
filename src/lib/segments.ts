/**
 * Canonical industry-segment constants (profile-redesign.md §5).
 *
 * Single source of truth for the eight segments. There are **two distinct
 * string spaces** and they MUST NOT be conflated:
 *
 *  - {@link Segment.id} — the value stored in `user_preferences.segments`
 *    (`text[]`) and rendered as the label in the profile UI. Matt's Dec-10
 *    decision #6 keeps this string as the stable identifier (no data
 *    migration), so it is the id even though it is human-readable.
 *  - {@link Segment.entitySegment} — the value stored in `entities.segment`.
 *    Membership lives here: the digest joins on this value, never on the raw
 *    stored string.
 *
 * For 5 of the 8 segments the two strings are identical; for 3 they drift
 * (`Mobile-First / F2P Specialists` → `Mobile-First / F2P`, etc.). Comparing
 * `user_preferences.segments` to `entities.segment` by raw equality would
 * silently drop every drifted segment, so the digest reader MUST map first.
 *
 * The values here are pinned to `supabase/migrations/011_seed_entities.sql`
 * (77 entity rows across these 8 `entities.segment` values — there is no 9th;
 * the "9 segments" comments in older code are stale).
 *
 * Note: card R2 (segments redesign) extends this module with per-segment
 * `label`/`definition` copy and a `SegmentsCard`. Extend `SEGMENTS` entries —
 * do not create a second constant elsewhere.
 */

export interface Segment {
  /** Stored in `user_preferences.segments`; the stable identifier. */
  id: string;
  /** The matching `entities.segment` membership value. */
  entitySegment: string;
}

export const SEGMENTS: readonly Segment[] = [
  { id: "Platform Holders & Big Tech", entitySegment: "Platform Holders & Big Tech" },
  { id: "Major Western Publishers", entitySegment: "Major Western Publishers" },
  { id: "Major Asian Publishers", entitySegment: "Major Asian Publishers" },
  { id: "Mobile-First / F2P Specialists", entitySegment: "Mobile-First / F2P" },
  { id: "PC/Console Studios & Indies", entitySegment: "PC/Console Studios & Indies" },
  { id: "Mid-Market / European Publishers", entitySegment: "Mid-Market / European Publishers" },
  { id: "Infrastructure / Middleware / Services", entitySegment: "Infrastructure / Middleware" },
  { id: "Investment / Holding / Corporate", entitySegment: "Investment / Holding" },
] as const;

/** stored id → `entities.segment`. */
const ENTITY_SEGMENT_BY_ID: ReadonlyMap<string, string> = new Map(
  SEGMENTS.map((s) => [s.id, s.entitySegment]),
);

/** `entities.segment` → stored id. */
const ID_BY_ENTITY_SEGMENT: ReadonlyMap<string, string> = new Map(
  SEGMENTS.map((s) => [s.entitySegment, s.id]),
);

/**
 * The `entities.segment` membership value a stored/display segment id maps to,
 * or `null` when the id is unknown (stale / typo'd / not one of the 8).
 */
export function entitySegmentForId(id: string | null | undefined): string | null {
  if (!id) return null;
  return ENTITY_SEGMENT_BY_ID.get(id) ?? null;
}

/**
 * The stored/display segment id an `entities.segment` value maps back to, or
 * `null` for an unknown/empty membership value. Used to label a
 * segment-sourced digest item with the reader-facing segment name.
 */
export function displayIdForEntitySegment(
  entitySegment: string | null | undefined,
): string | null {
  if (!entitySegment) return null;
  return ID_BY_ENTITY_SEGMENT.get(entitySegment) ?? null;
}

/**
 * Map a user's stored segment ids to the set of `entities.segment` values they
 * cover. Unknown / stale ids are ignored rather than throwing, so a drifted
 * preference string can never crash the digest.
 */
export function entitySegmentsForUser(
  segmentIds: readonly string[] | null | undefined,
): Set<string> {
  const out = new Set<string>();
  for (const id of segmentIds ?? []) {
    const entitySegment = ENTITY_SEGMENT_BY_ID.get(id);
    if (entitySegment) out.add(entitySegment);
  }
  return out;
}

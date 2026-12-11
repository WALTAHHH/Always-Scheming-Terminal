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
 * Card R2 (segments redesign, issue #33) added the per-segment `label` and
 * `definition` copy below and the `SegmentsCard` that renders it. The catalogue
 * stays here as the single source of truth; do not create a second constant
 * elsewhere. Card R2 also verified the 9-vs-8 question: there is NO missing 9th
 * segment. `docs/company-list-v1.md` documents 8 segments (its own summary
 * table totals 77 across 8 rows) while its header — and the seed migration's
 * header comment, and the old inline `SEGMENTS` copy in the profile page — say
 * "9". Those "9"s are stale count errors; the list has always been 8.
 */

export interface Segment {
  /** Stored in `user_preferences.segments`; the stable identifier. */
  id: string;
  /** The matching `entities.segment` membership value. */
  entitySegment: string;
  /**
   * Profile-facing label. Currently identical to {@link Segment.id} — the
   * stored string is human-readable, so the card shows it verbatim (Matt's
   * Dec-10 decision #6: the stored string stays the id, no migration). Kept as
   * its own field so a future label change can't silently rename the id.
   */
  label: string;
  /** One-line, product-owned definition shown under the label (R2 draft copy). */
  definition: string;
}

export const SEGMENTS: readonly Segment[] = [
  {
    id: "Platform Holders & Big Tech",
    entitySegment: "Platform Holders & Big Tech",
    label: "Platform Holders & Big Tech",
    definition:
      "The console, PC-store and OS owners every game has to ship onto.",
  },
  {
    id: "Major Western Publishers",
    entitySegment: "Major Western Publishers",
    label: "Major Western Publishers",
    definition:
      "Large public Western publishers with AAA and live-service portfolios.",
  },
  {
    id: "Major Asian Publishers",
    entitySegment: "Major Asian Publishers",
    label: "Major Asian Publishers",
    definition:
      "The biggest Chinese, Japanese and Korean game companies.",
  },
  {
    id: "Mobile-First / F2P Specialists",
    entitySegment: "Mobile-First / F2P",
    label: "Mobile-First / F2P Specialists",
    definition: "Studios built around free-to-play and mobile-first models.",
  },
  {
    id: "PC/Console Studios & Indies",
    entitySegment: "PC/Console Studios & Indies",
    label: "PC/Console Studios & Indies",
    definition: "Independent and first-party studios making PC and console games.",
  },
  {
    id: "Mid-Market / European Publishers",
    entitySegment: "Mid-Market / European Publishers",
    label: "Mid-Market / European Publishers",
    definition: "Mid-cap and European publishers, studios and service groups.",
  },
  {
    id: "Infrastructure / Middleware / Services",
    entitySegment: "Infrastructure / Middleware",
    label: "Infrastructure / Middleware / Services",
    definition:
      "Engines, tooling, ad/networking and backend services the industry runs on.",
  },
  {
    id: "Investment / Holding / Corporate",
    entitySegment: "Investment / Holding",
    label: "Investment / Holding / Corporate",
    definition: "Holdings, funds and corporate owners with gaming stakes.",
  },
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
 * The eight stored ids — the only values that may legitimately appear in
 * `user_preferences.segments`. Derived from {@link SEGMENTS} so the catalogue
 * and the validator can never drift.
 */
export const SEGMENT_IDS: readonly string[] = SEGMENTS.map((s) => s.id);

const SEGMENT_ID_SET: ReadonlySet<string> = new Set(SEGMENT_IDS);

/**
 * Type guard: is `value` one of the canonical stored segment ids? Used by the
 * PATCH route to validate `user_preferences.segments` against the catalogue
 * (profile-redesign.md §5 / §7 R7) instead of trusting the client's raw array.
 */
export function isKnownSegmentId(value: unknown): value is string {
  return typeof value === "string" && SEGMENT_ID_SET.has(value);
}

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

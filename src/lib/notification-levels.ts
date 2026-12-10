/**
 * Relevance levels for the /profile Notifications card (profile-redesign.md §4a).
 *
 * The three presets map directly to `user_preferences.watchlist_min_score`, the
 * threshold the alert fan-out + weekly digest compare against
 * `signals.investment_relevance_score` (0–1, produced by the LLM extractor) when
 * deciding whether a followed-company signal is "relevant enough" to send. The
 * UI must never expose the raw number as the control (that was P1-2); it shows a
 * named level instead.
 *
 * The number is not hidden from users, though: the digest email already prints
 * "Relevance N" where N = round(score × 100) (`digestRelevance` in `email.ts`),
 * so the helper copy's "relevance 75+" matches exactly what the email shows.
 *
 * Matt's Dec-10 decision #3 approves these values:
 *   0.90  Top signals only
 *   0.75  Balanced   (default — keeps today's DB default, zero change for
 *                     existing users; see §8 "do not change the default")
 *   0.50  Broad
 *
 * A stored value that is none of the three (an existing user who set a custom
 * threshold before this change) is NEVER coerced — the card surfaces it as a
 * "Custom" option (see {@link customLevelLabel}).
 */

export type NotificationLevelId = "top" | "balanced" | "broad";

export interface NotificationLevel {
  id: NotificationLevelId;
  /** Radio label shown to the user. */
  label: string;
  /** Stored `watchlist_min_score` value (0–1). */
  value: number;
  /** One-line helper copy shown for the selected level. */
  helper: string;
}

export const NOTIFICATION_LEVELS: readonly NotificationLevel[] = [
  {
    id: "top",
    label: "Top signals only",
    value: 0.9,
    helper: "Only the strongest signals (relevance 90+).",
  },
  {
    id: "balanced",
    label: "Balanced",
    value: 0.75,
    helper: "The usual mix (relevance 75+).",
  },
  {
    id: "broad",
    label: "Broad",
    value: 0.5,
    helper: "More signals, including lower-relevance ones.",
  },
] as const;

/** The default level id ("Balanced"). */
export const DEFAULT_NOTIFICATION_LEVEL: NotificationLevelId = "balanced";

/** The default stored value (0.75) — mirrors the DB default (§8). */
export const DEFAULT_NOTIFICATION_LEVEL_VALUE = 0.75;

/**
 * Float tolerance for matching a stored score against a preset. `0.9`, `0.75`
 * and `0.5` are all exactly representable in IEEE-754, but a value that has
 * round-tripped through JSON/PostgREST is compared with a small epsilon so a
 * 0.9000000000000001 never silently reads as "Custom".
 */
const EPSILON = 1e-9;

/**
 * The preset a stored score corresponds to, or `null` when the value is missing,
 * non-finite, or not one of the three presets (a "Custom" value).
 */
export function notificationLevelForValue(
  value: number | null | undefined,
): NotificationLevel | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return NOTIFICATION_LEVELS.find((l) => Math.abs(l.value - value) < EPSILON) ?? null;
}

/** Look a level up by id, falling back to the default ("Balanced"). */
export function notificationLevelById(id: NotificationLevelId): NotificationLevel {
  return (
    NOTIFICATION_LEVELS.find((l) => l.id === id) ??
    NOTIFICATION_LEVELS.find((l) => l.id === DEFAULT_NOTIFICATION_LEVEL) ??
    NOTIFICATION_LEVELS[1]
  );
}

/**
 * "90+" / "75+" / "50+" — the same "relevance N+" phrasing the digest email
 * uses, so the UI and the email never disagree about what a level means.
 */
export function relevanceThresholdLabel(value: number): string {
  return `${Math.round(value * 100)}+`;
}

/**
 * Label for the "Custom" row shown when a stored value matches no preset. The
 * value is echoed back verbatim and never rewritten (spec §4a).
 */
export function customLevelLabel(value: number): string {
  return `Custom: ${value.toFixed(2)} (set before this change)`;
}

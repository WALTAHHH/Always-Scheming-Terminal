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
 * so the helper copy's "relevance 65+" matches exactly what the email shows.
 *
 * Values (Matt, 2026-12-16, rescaled for the rubric-v2 scores in decision 010;
 * migration 034 moves stored values and the DB default):
 *   0.90  Top signals only
 *   0.65  Balanced   (default)
 *   0.45  Broad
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
    value: 0.65,
    helper: "The usual mix (relevance 65+).",
  },
  {
    id: "broad",
    label: "Broad",
    value: 0.45,
    helper: "More signals, including lower-relevance ones.",
  },
] as const;

/** The default level id ("Balanced"). */
export const DEFAULT_NOTIFICATION_LEVEL: NotificationLevelId = "balanced";

/** The default stored value (0.65) — mirrors the DB default (migration 034). */
export const DEFAULT_NOTIFICATION_LEVEL_VALUE = 0.65;

/**
 * Float tolerance for matching a stored score against a preset. A value that
 * has round-tripped through JSON/PostgREST (numeric column) is compared with a
 * small epsilon so a 0.6500000000000001 never silently reads as "Custom".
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
 * "90+" / "65+" / "45+" — the same "relevance N+" phrasing the digest email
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

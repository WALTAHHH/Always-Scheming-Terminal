"use client";

/**
 * E3 + R4 — `FollowingCard` (spec §7 E3/R4, IA §2 "Companies you follow").
 *
 * The /profile coverage section listing the watched companies with the
 * per-row unfollow control, the pending/error states, and the pinned empty
 * state.
 *
 * R4 (spec §6c, wireframes §6):
 *   - the card title is "Companies you follow" (was "Following"), with the
 *     count appended when the list is non-empty;
 *   - a failed unfollow now offers "Retry" next to the message, re-firing the
 *     DELETE for the row that failed instead of making the user hunt for it;
 *   - the card carries the `#following` anchor the digest card's dependency
 *     hint links to.
 *
 * Presentational only: the watchlist, the in-flight id, the failure state and
 * the DELETE handler stay in the page; this component receives values +
 * callbacks as props.
 */

import ProfileCard from "./ProfileCard";
import type { WatchlistEntry } from "@/lib/watchlist";

// Exact empty-state copy for the Following section (spec §5.4). Kept as a
// literal constant so source-assertion/copy tests can match it verbatim.
// §8: this wording is pinned — do not change it without updating its test.
const FOLLOWING_EMPTY_STATE =
  "You're not watching any companies yet. Open any company from the feed and tap ★ Watch.";

// Fallback label when an entity row cannot be resolved (deleted, or the detail
// lookup failed). The raw entity_id must never reach the UI — a UUID tells the
// user nothing and looks like a bug.
const UNKNOWN_COMPANY = "Unknown company";

/**
 * The last failed unfollow. R4 keeps the entity_id alongside the message so the
 * error row can offer a Retry that re-fires the DELETE for that exact row.
 */
export interface UnwatchFailure {
  entityId: string;
  message: string;
}

export interface FollowingCardProps {
  /** The watched companies to list (empty ⇒ pinned empty state). */
  watchlist: WatchlistEntry[];
  /** entity_id of the row whose DELETE is in flight, or null. */
  unwatching: string | null;
  /** The failed unfollow (message + row id) shown with a Retry, or null. */
  unwatchError: UnwatchFailure | null;
  /** P0-1: true while writes are gated off (load failed) — unfollow is inert. */
  writesDisabled: boolean;
  /** Fired with the entity_id when the user clicks a row's unfollow button. */
  onUnwatch: (entityId: string) => void;
}

export default function FollowingCard({
  watchlist,
  unwatching,
  unwatchError,
  writesDisabled,
  onUnwatch,
}: FollowingCardProps) {
  return (
    <ProfileCard
      title={
        <>
          Companies you follow
          {watchlist.length > 0 && (
            <span className="font-normal text-ast-muted">
              {" "}
              ({watchlist.length})
            </span>
          )}
        </>
      }
    >
      {/* Anchor target for the digest card's "follow a company" hint (§6c).
          ProfileCard has no id prop yet — R1 owns the rail anchors, so keep
          this local to the card rather than widening the shell here. */}
      <span id="following" className="block scroll-mt-24" aria-hidden="true" />

      <p className="text-sm text-ast-muted mb-4">
        Companies you watch. When a high-importance signal lands on one, it
        shows up in your alerts and weekly digest.
      </p>

      {watchlist.length === 0 ? (
        <div className="text-sm text-ast-muted" data-testid="following-empty">
          {FOLLOWING_EMPTY_STATE}
        </div>
      ) : (
        <>
          <ul className="space-y-2">
            {watchlist.map((entry) => {
              // Name first, never the id: an unresolved entity falls back
              // to a human label but the row stays removable.
              const name =
                entry.entity?.canonical_name?.trim() || UNKNOWN_COMPANY;
              const meta = [entry.entity?.ticker, entry.entity?.exchange]
                .filter(
                  (part): part is string =>
                    typeof part === "string" && part.trim() !== ""
                )
                .join(" · ");
              const pending = unwatching === entry.entity_id;

              return (
                <li
                  key={entry.entity_id}
                  className="flex items-center justify-between gap-3 p-3 bg-ast-bg/50 border border-ast-border/60 rounded"
                  data-testid="following-row"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-ast-text truncate">
                      {name}
                    </div>
                    {(meta || entry.entity?.entity_type) && (
                      <div className="flex items-center gap-2 mt-1 min-w-0">
                        {meta && (
                          <span className="text-xs text-ast-muted truncate">
                            {meta}
                          </span>
                        )}
                        {entry.entity?.entity_type && (
                          <span className="shrink-0 text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded-full border border-ast-border text-ast-muted">
                            {entry.entity.entity_type}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => onUnwatch(entry.entity_id)}
                    disabled={pending || writesDisabled}
                    aria-disabled={pending || writesDisabled}
                    aria-label={`Unfollow ${name}`}
                    className="shrink-0 px-2 py-1 rounded text-xs text-ast-muted hover:text-red-400 hover:bg-ast-bg disabled:opacity-50 disabled:cursor-wait"
                  >
                    {pending ? "unfollowing..." : "✕"}
                  </button>
                </li>
              );
            })}
          </ul>
          {unwatchError && (
            <p
              className="mt-3 text-sm text-red-400"
              role="alert"
              data-testid="following-error"
            >
              {unwatchError.message}{" "}
              <button
                type="button"
                onClick={() => onUnwatch(unwatchError.entityId)}
                disabled={writesDisabled || unwatching !== null}
                aria-disabled={writesDisabled || unwatching !== null}
                className="underline underline-offset-2 hover:text-red-300 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                Retry
              </button>
            </p>
          )}
        </>
      )}
    </ProfileCard>
  );
}
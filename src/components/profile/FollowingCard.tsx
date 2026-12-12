"use client";

/**
 * E3 — `FollowingCard` (spec §7 E3, IA §2 "Companies you follow").
 *
 * The /profile "Following" section: the list of watched companies with the
 * per-row unfollow control, the pending/error states, and the pinned empty
 * state.
 *
 * Pure presentational extraction of the markup that used to live inline in
 * `app/profile/page.tsx` — no behaviour change. The watchlist, the in-flight id,
 * the error message and the DELETE handler stay in the page; this component
 * receives values + callbacks as props. The two copy constants (`FOLLOWING_EMPTY_STATE`,
 * `UNKNOWN_COMPANY`) move here with the markup, since only this card renders them.
 */

import ProfileCard from "./ProfileCard";
import type { WatchlistEntry } from "@/lib/watchlist";

// Exact empty-state copy for the Following section (spec §5.4). Kept as a
// literal constant so source-assertion/copy tests can match it verbatim.
const FOLLOWING_EMPTY_STATE =
  "You're not watching any companies yet. Open any company from the feed and tap ★ Watch.";

// Fallback label when an entity row cannot be resolved (deleted, or the detail
// lookup failed). The raw entity_id must never reach the UI — a UUID tells the
// user nothing and looks like a bug.
const UNKNOWN_COMPANY = "Unknown company";

export interface FollowingCardProps {
  /** The watched companies to list (empty ⇒ pinned empty state). */
  watchlist: WatchlistEntry[];
  /** entity_id of the row whose DELETE is in flight, or null. */
  unwatching: string | null;
  /** Message shown when the last unfollow failed, or null. */
  unwatchError: string | null;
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
    <ProfileCard title="Following">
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
            <p className="mt-3 text-sm text-red-400" role="alert">
              {unwatchError}
            </p>
          )}
        </>
      )}
    </ProfileCard>
  );
}

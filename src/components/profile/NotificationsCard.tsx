"use client";

/**
 * E3 — `NotificationsCard` (spec §7 E3, IA §2 "Notifications").
 *
 * The /profile "Notifications" section: the weekly-digest toggle, the alert
 * threshold slider and the inline save status.
 *
 * Pure presentational extraction of the markup that used to live inline in
 * `app/profile/page.tsx` — no behaviour change. The digest/min-score state and
 * the PATCH handler stay in the page; this component receives values + callbacks
 * as props.
 */

import ProfileCard from "./ProfileCard";

export interface NotificationsCardProps {
  /** Whether the weekly email digest is on (`watchlist_email === true`). */
  digestEnabled: boolean;
  /** Alert threshold (`watchlist_min_score`, 0–1). */
  minScore: number;
  /**
   * R4: whether the user follows at least one company. The digest only sends
   * for companies you follow, so with none the card shows the dependency hint
   * (§6c "Notifications, Following empty"). The toggle stays usable.
   */
  hasFollowing: boolean;
  /** Save state of the last notification-prefs commit. */
  status: "idle" | "saving" | "saved" | "error";
  /** P0-1: true while writes are gated off (load failed) — every control is inert. */
  writesDisabled: boolean;
  /** Fired when the digest checkbox is toggled. */
  onToggleDigest: () => void;
  /** Fired with the next threshold value when the slider moves. */
  onMinScoreChange: (value: number) => void;
}

export default function NotificationsCard({
  digestEnabled,
  minScore,
  hasFollowing,
  status,
  writesDisabled,
  onToggleDigest,
  onMinScoreChange,
}: NotificationsCardProps) {
  return (
    <ProfileCard title="Notifications">
      <p className="text-sm text-ast-muted mb-4">
        Weekly email digest of high-importance signals for the companies
        you follow
      </p>

      <div className="space-y-5">
        <label className="flex items-start gap-3 cursor-pointer">
          <input
            type="checkbox"
            checked={digestEnabled}
            onChange={onToggleDigest}
            disabled={writesDisabled}
            aria-disabled={writesDisabled}
            className="mt-1 w-4 h-4 rounded border-ast-border text-ast-accent focus:ring-ast-accent disabled:opacity-50 disabled:cursor-not-allowed"
          />
          <div>
            <div className="text-sm text-ast-text">
              Weekly Watchlist Digest
            </div>
            <div className="text-xs text-ast-muted">
              One email a week — the top signals on companies you follow
            </div>
          </div>
        </label>

        {/* R4 digest-dependency hint (§6c, §6 wireframe): the weekly digest
            only sends signals for companies you follow, so point a first-time
            user at the Companies card. Deliberately does not disable the
            toggle — the preference is still savable before following anyone. */}
        {!hasFollowing && (
          <p
            className="text-xs text-ast-muted"
            data-testid="digest-following-hint"
          >
            Hint: Follow at least one company to receive alerts.{" "}
            <a href="#following" className="text-ast-accent hover:underline">
              Companies you follow
            </a>
          </p>
        )}

        <div>
          <label
            htmlFor="watchlist-min-score"
            className="block text-sm font-medium text-ast-muted mb-2"
          >
            Alert threshold{" "}
            <span className="text-ast-text">{minScore.toFixed(2)}</span>
          </label>
          <input
            id="watchlist-min-score"
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={minScore}
            onChange={(e) => onMinScoreChange(Number(e.target.value))}
            disabled={writesDisabled}
            aria-disabled={writesDisabled}
            className="w-full accent-ast-accent disabled:opacity-50 disabled:cursor-not-allowed"
          />
          <p className="text-xs text-ast-muted mt-2">
            Only signals scoring {minScore.toFixed(2)} or higher are sent.
            Default 0.75.
          </p>
        </div>

        {status === "saved" && (
          <span className="text-sm text-ast-accent" role="status">
            ✓ Saved
          </span>
        )}
        {status === "error" && (
          <span className="text-sm text-red-400" role="alert">
            Failed to save — try again
          </span>
        )}
      </div>
    </ProfileCard>
  );
}

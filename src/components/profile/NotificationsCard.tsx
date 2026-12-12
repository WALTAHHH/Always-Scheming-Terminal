"use client";

/**
 * E3 + R3 + R4 — `NotificationsCard` (spec §7 R3, §4 "Notification controls").
 *
 * The /profile "Notifications" section:
 *
 *   - the weekly-digest toggle, and
 *   - the **relevance level** segmented control (Top signals only 0.90 /
 *     Balanced 0.75 (default) / Broad 0.50), replacing the raw 0.75 slider
 *     (P1-2: a model score is not a user-facing control).
 *
 * Both controls commit on click and autosave through the shared `useSaveField`
 * hook (spec §3): each shows its own `Saving…` → `✓ Saved · Undo` →
 * `Couldn't save — Retry` line next to itself, with a 5 s Undo and rollback to
 * the last server-confirmed value on failure.
 *
 * R4 (spec §6c, §4b): when the user follows no company, the digest would send
 * nothing, so a hint row points up to the "Companies you follow" card. The
 * toggle stays usable — the preference is savable before following anyone.
 *
 * The card owns no fetch and no state: the page owns the save lifecycle and
 * passes the two `SaveField`s (from `useSaveField`) plus the P0-1 write gate as
 * props, exactly like the other extracted cards.
 */

import ProfileCard from "./ProfileCard";
import SaveStatus from "./SaveStatus";
import type { SaveField } from "./useSaveField";
import {
  NOTIFICATION_LEVELS,
  notificationLevelForValue,
  customLevelLabel,
} from "@/lib/notification-levels";

export interface NotificationsCardProps {
  /** Weekly-digest save field — value is `watchlist_email`. */
  digest: SaveField<boolean>;
  /** Relevance-level save field — value is `watchlist_min_score`. */
  relevance: SaveField<number>;
  /**
   * R4: whether the user follows at least one company. The digest only sends
   * for companies you follow, so with none the card shows the dependency hint
   * (§6c "Notifications, Following empty"). The toggle stays usable.
   */
  hasFollowing: boolean;
  /** P0-1: true while writes are gated off (load failed) — every control is inert. */
  writesDisabled: boolean;
}

interface RelevanceRadioProps {
  label: string;
  value: number;
  helper?: string;
  checked: boolean;
  disabled: boolean;
  onSelect: () => void;
}

/** One option in the relevance segmented control. */
function RelevanceRadio({
  label,
  value,
  helper,
  checked,
  disabled,
  onSelect,
}: RelevanceRadioProps) {
  return (
    <label
      className={`flex items-start gap-3 ${
        disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer"
      }`}
    >
      <input
        type="radio"
        name="relevance-level"
        value={value}
        checked={checked}
        onChange={onSelect}
        disabled={disabled}
        aria-disabled={disabled}
        className="mt-1 w-4 h-4 border-ast-border text-ast-accent focus:ring-ast-accent disabled:cursor-not-allowed"
      />
      <span>
        <span className="block text-sm text-ast-text">{label}</span>
        {helper ? (
          <span className="block text-xs text-ast-muted">{helper}</span>
        ) : null}
      </span>
    </label>
  );
}

export default function NotificationsCard({
  digest,
  relevance,
  hasFollowing,
  writesDisabled,
}: NotificationsCardProps) {
  // A stored value that is none of the three presets (set before this change)
  // is surfaced as an extra "Custom" option and never coerced (spec §4a).
  const customValue =
    notificationLevelForValue(relevance.value) === null ? relevance.value : null;

  return (
    <ProfileCard title="Notifications">
      <div className="space-y-6">
        {/* Weekly digest toggle — commit on click, autosave + Undo (§4b). */}
        <div>
          <label className="flex items-start gap-3 cursor-pointer">
            <input
              type="checkbox"
              checked={digest.value}
              onChange={() => digest.setValue(!digest.value)}
              disabled={writesDisabled}
              aria-disabled={writesDisabled}
              className="mt-1 w-4 h-4 rounded border-ast-border text-ast-accent focus:ring-ast-accent disabled:opacity-50 disabled:cursor-not-allowed"
            />
            <div>
              <div className="text-sm text-ast-text">Email me a weekly digest</div>
              <div className="text-xs text-ast-muted">
                One email a week, sent Mondays (UTC) — Sunday afternoon in Pacific
                time. Covers the last 7 days of alerts for companies you follow,
                most relevant first.
              </div>
            </div>
          </label>
          <div className="mt-2 pl-7">
            <SaveStatus
              status={digest.status}
              dirty={digest.dirty}
              canUndo={digest.canUndo}
              canRetry={digest.canRetry}
              faded={digest.faded}
              onUndo={digest.undo}
              onRetry={digest.retry}
              disabled={writesDisabled}
            />
          </div>

          {/* R4 digest-dependency hint (§6c, §6 wireframe): the weekly digest
              only sends signals for companies you follow, so point a first-time
              user at the Companies card. Deliberately does not disable the
              toggle — the preference is still savable before following anyone.
              a11y (axe link-in-text-block): the link sits inside a paragraph, so
              it must not be distinguishable by colour alone — it carries a
              permanent underline drawn with the accent theme token. */}
          {!hasFollowing && (
            <p
              className="text-xs text-ast-muted mt-2 pl-7"
              data-testid="digest-following-hint"
            >
              Hint: Follow at least one company to receive alerts.{" "}
              <a
                href="#following"
                className="text-ast-accent underline decoration-ast-accent/60 underline-offset-2 hover:decoration-ast-accent"
              >
                Companies you follow
              </a>
            </p>
          )}
        </div>

        {/* Relevance level — segmented control, commit on click (§4a). */}
        <fieldset
          disabled={writesDisabled}
          aria-disabled={writesDisabled}
          className="border-0 p-0 m-0"
        >
          <legend className="block text-sm font-medium text-ast-muted mb-1">
            Relevance
          </legend>
          <p className="text-xs text-ast-muted mb-3">
            Choose how selective your alerts are. Applies to in-app alerts and the
            weekly digest.
          </p>

          <div className="space-y-2">
            {NOTIFICATION_LEVELS.map((level) => (
              <RelevanceRadio
                key={level.id}
                label={level.label}
                value={level.value}
                helper={level.helper}
                checked={relevance.value === level.value}
                disabled={writesDisabled}
                onSelect={() => relevance.setValue(level.value)}
              />
            ))}
            {customValue !== null && (
              <RelevanceRadio
                label={customLevelLabel(customValue)}
                value={customValue}
                checked
                disabled={writesDisabled}
                onSelect={() => relevance.setValue(customValue)}
              />
            )}
          </div>

          <div className="mt-2">
            <SaveStatus
              status={relevance.status}
              dirty={relevance.dirty}
              canUndo={relevance.canUndo}
              canRetry={relevance.canRetry}
              faded={relevance.faded}
              onUndo={relevance.undo}
              onRetry={relevance.retry}
              disabled={writesDisabled}
            />
          </div>
        </fieldset>
      </div>
    </ProfileCard>
  );
}

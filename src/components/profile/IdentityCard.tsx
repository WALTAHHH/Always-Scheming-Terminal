"use client";

/**
 * E1 — `IdentityCard` (spec §7 E1, IA §2 "Basics").
 *
 * The /profile "Identity" section: avatar initials, the editable display name
 * with its explicit Save button, and the read-only email field.
 *
 * Pure presentational extraction of the markup that used to live inline in
 * `app/profile/page.tsx` — no behaviour change. State and the PATCH handler stay
 * in the page; this component receives values + callbacks as props.
 */

import ProfileCard from "./ProfileCard";

export interface IdentityCardProps {
  /** Current (possibly unsaved) display-name value. */
  displayName: string;
  /** Account email, shown read-only. */
  email: string;
  /** Pre-computed avatar initials (from the display name, else the email). */
  initials: string;
  /** A display-name PATCH is in flight. */
  saving: boolean;
  /** P0-1: true while writes are gated off (load failed) — every control is inert. */
  writesDisabled: boolean;
  /** Fired on each keystroke with the next display-name value. */
  onDisplayNameChange: (value: string) => void;
  /** Fired by the explicit Save button. */
  onSave: () => void;
}

export default function IdentityCard({
  displayName,
  email,
  initials,
  saving,
  writesDisabled,
  onDisplayNameChange,
  onSave,
}: IdentityCardProps) {
  return (
    <ProfileCard title="Identity">
      <div className="flex items-center gap-4 mb-4">
        <div className="w-16 h-16 rounded-full bg-ast-accent/20 border-2 border-ast-accent/40 flex items-center justify-center text-ast-accent text-xl font-semibold">
          {initials}
        </div>
        <div className="flex-1">
          <div className="text-sm text-ast-muted mb-1">Avatar</div>
          <div className="text-xs text-ast-muted">Initials from your name or email</div>
        </div>
      </div>

      <div className="space-y-4">
        <div>
          <label className="block text-sm font-medium text-ast-muted mb-2">
            Display Name
          </label>
          <div className="flex gap-2">
            <input
              type="text"
              value={displayName}
              onChange={(e) => onDisplayNameChange(e.target.value)}
              disabled={writesDisabled}
              aria-disabled={writesDisabled}
              className="flex-1 px-3 py-2 bg-ast-bg border border-ast-border rounded text-ast-text focus:outline-none focus:ring-2 focus:ring-ast-accent disabled:opacity-50 disabled:cursor-not-allowed"
              placeholder="Your display name"
            />
            <button
              onClick={onSave}
              disabled={saving || writesDisabled}
              aria-disabled={saving || writesDisabled}
              className="px-4 py-2 bg-ast-accent text-ast-bg rounded font-medium hover:bg-ast-accent/90 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {saving ? "Saving..." : "Save"}
            </button>
          </div>
          {displayName === email.split('@')[0] && (
            <p className="text-xs text-ast-muted mt-2">
              Auto-set from your email — feel free to update
            </p>
          )}
        </div>

        <div>
          <label className="block text-sm font-medium text-ast-muted mb-2">
            Email
          </label>
          <input
            type="text"
            value={email}
            readOnly
            className="w-full px-3 py-2 bg-ast-bg/50 border border-ast-border rounded text-ast-muted cursor-not-allowed"
          />
        </div>
      </div>
    </ProfileCard>
  );
}

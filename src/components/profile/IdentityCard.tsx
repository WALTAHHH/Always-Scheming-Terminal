"use client";

/**
 * E1 — `IdentityCard` (spec §7 E1, IA §2 "Basics").
 *
 * The /profile "Identity" section: avatar initials, the editable display name
 * with its explicit Save button, and the read-only email field.
 *
 * F4 (#34) layers client validation + save feedback onto the same markup:
 *   - the display name is validated on every keystroke via the SHARED rules in
 *     `@/lib/display-name` (the server re-checks, as the authority) so an
 *     out-of-range value can never reach the API from the UI;
 *   - the explicit Save button stays (Matt's Dec 10 decision), but is disabled
 *     while the value is invalid;
 *   - `SaveStatus` renders Saving… / ✓ Saved / Couldn't save — Retry next to the
 *     control, driven by the lifecycle state owned by the page.
 *
 * State and the PATCH handler stay in `app/profile/page.tsx`; this component
 * receives the value, the save lifecycle, and the callbacks as props.
 */

import ProfileCard from "./ProfileCard";
import SaveStatus from "./SaveStatus";
import type { SaveFieldStatus } from "./useSaveField";
import { validateDisplayName } from "@/lib/display-name";
import { BTN_PRIMARY, BTN_SECONDARY, FIELD_LABEL, TEXT_INPUT } from "./styles";

export interface IdentityCardProps {
  /** Current (possibly unsaved) display-name value. */
  displayName: string;
  /** Account email, shown read-only. */
  email: string;
  /** Pre-computed avatar initials (from the display name, else the email). */
  initials: string;
  /** P0-1: true while writes are gated off (load failed) — every control is inert. */
  writesDisabled: boolean;
  /** F4: save lifecycle for the display name (`idle`/`saving`/`saved`/`error`). */
  status: SaveFieldStatus;
  /** F4: server-side failure reason surfaced next to the field, or null. */
  error?: string | null;
  /** F4: the local value differs from the last server-confirmed one. */
  dirty?: boolean;
  /** Fired on each keystroke with the next display-name value. */
  onDisplayNameChange: (value: string) => void;
  /** Fired by the explicit Save button (also used to retry a failed save). */
  onSave: () => void;
}

export default function IdentityCard({
  displayName,
  email,
  initials,
  writesDisabled,
  status,
  error = null,
  dirty = false,
  onDisplayNameChange,
  onSave,
}: IdentityCardProps) {
  // Shared rule set — the exact function the PATCH route imports.
  const validation = validateDisplayName(displayName);
  const saving = status === "saving";

  // Show the client-introduced error only once the user has actually edited
  // (so a pristine, empty field for a brand-new user isn't shouted at), but
  // always surface a server rejection.
  const clientError = !validation.ok && dirty ? validation.error : null;
  const inlineError = clientError ?? (status === "error" ? error : null);

  return (
    <ProfileCard title="Identity">
      <div className="flex items-center gap-4 mb-4">
        <div className="w-12 h-12 sm:w-14 sm:h-14 shrink-0 rounded-full bg-ast-accent/20 border-2 border-ast-accent/40 flex items-center justify-center text-ast-accent text-base font-mono font-semibold">
          {initials}
        </div>
        <div className="flex-1">
          <div className="text-[10px] font-mono uppercase tracking-wider text-ast-muted mb-1">Avatar</div>
          <div className="text-xs text-ast-muted">Initials from your name or email</div>
        </div>
      </div>

      <div className="space-y-4">
        <div>
          {/* a11y: explicit label association — the field's only name was its
              placeholder, which is not a reliable accessible name. */}
          <label
            htmlFor="identity-display-name"
            className={FIELD_LABEL}
          >
            Display name
          </label>
          <div className="flex gap-2">
            <input
              id="identity-display-name"
              type="text"
              value={displayName}
              onChange={(e) => onDisplayNameChange(e.target.value)}
              disabled={writesDisabled}
              aria-disabled={writesDisabled}
              aria-invalid={!validation.ok}
              aria-describedby={inlineError ? "display-name-error" : undefined}
              className={`${TEXT_INPUT} flex-1 min-w-0`}
              placeholder="Your display name"
            />
            <button
              onClick={onSave}
              disabled={saving || writesDisabled || !validation.ok}
              aria-disabled={saving || writesDisabled || !validation.ok}
              // Filled only when there is something to save, so an unchanged name
              // does not shout for attention.
              className={dirty ? BTN_PRIMARY : `${BTN_SECONDARY} px-4 py-2`}
            >
              {saving ? "Saving..." : "Save"}
            </button>
          </div>

          {displayName === email.split('@')[0] && (
            <p className="text-xs text-ast-muted mt-2">
              Auto-set from your email — feel free to update
            </p>
          )}

          {inlineError && (
            <p
              id="display-name-error"
              role="alert"
              data-testid="display-name-error"
              className="text-xs text-red-400 mt-2"
            >
              {inlineError}
            </p>
          )}

          <SaveStatus
            status={status}
            dirty={dirty}
            canRetry={status === "error"}
            onRetry={onSave}
            disabled={writesDisabled}
            className="mt-2"
          />
        </div>

        <div>
          {/* a11y (axe `label`, critical): the read-only email input had no
              accessible name — the visible "Email" label was not associated. */}
          <label
            htmlFor="identity-email"
            className={FIELD_LABEL}
          >
            Email
          </label>
          <input
            id="identity-email"
            type="text"
            value={email}
            readOnly
            className="w-full px-3 py-2 bg-ast-bg/50 border border-ast-border rounded text-sm font-mono text-ast-muted cursor-not-allowed focus:outline-none focus:border-ast-accent"
          />
        </div>
      </div>
    </ProfileCard>
  );
}

"use client";

/**
 * E1 — `IdentityCard` (spec §7 E1, IA §2 "Basics").
 *
 * The /profile "Identity" section: the avatar (initials or an icon), the editable display name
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

import AvatarPicker from "./AvatarPicker";
import ProfileCard from "./ProfileCard";
import SaveStatus from "./SaveStatus";
import type { SaveField, SaveFieldStatus } from "./useSaveField";
import type { AvatarIconId } from "@/lib/avatar-icons";
import { validateDisplayName } from "@/lib/display-name";
import { BTN_PRIMARY, BTN_SECONDARY_LG, FIELD_LABEL, TEXT_INPUT } from "./styles";

export interface IdentityCardProps {
  /** Current (possibly unsaved) display-name value. */
  displayName: string;
  /** Account email, shown read-only. */
  email: string;
  /** Pre-computed avatar initials (from the display name, else the email). */
  initials: string;
  /** The picked avatar icon (null is initials), saved on click. */
  avatar: SaveField<AvatarIconId | null>;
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
  avatar,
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
      <AvatarPicker avatar={avatar} initials={initials} writesDisabled={writesDisabled} />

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
              className={dirty ? BTN_PRIMARY : BTN_SECONDARY_LG}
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

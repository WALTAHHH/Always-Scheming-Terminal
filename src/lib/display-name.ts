/**
 * Shared display-name validation (spec §3 "Display name", §7 F4, issue #34).
 *
 * One rule set, imported by BOTH sides so they can never drift:
 *   - the client (`components/profile/IdentityCard.tsx`) validates on every
 *     keystroke to give immediate inline feedback and gate the Save button;
 *   - the server (`PATCH /api/user/preferences`) re-validates as the authority,
 *     so a value that bypassed the UI (curl, a stale tab) is still rejected.
 *
 * Deliberately dependency-free and DOM-free (no zod, no React) — mirrors
 * `lib/entity-validation.ts`: a route handler only needs a few string checks,
 * and keeping it import-free keeps the module safe anywhere.
 *
 * Rules (spec §3):
 *   - must be a string
 *   - trimmed of surrounding whitespace (the trimmed value is what gets saved)
 *   - 1–`DISPLAY_NAME_MAX_LENGTH` characters after trimming (empty is invalid)
 *   - no control characters / line breaks (it renders as a single-line label)
 */

/** Maximum display-name length after trimming. */
export const DISPLAY_NAME_MAX_LENGTH = 40;

export interface DisplayNameValidation {
  /** `true` when the value passes every rule. */
  ok: boolean;
  /** Normalised (trimmed) candidate value — always populated, even when invalid. */
  value: string;
  /** Human-readable failure reason, or `null` when `ok`. */
  error: string | null;
}

/** Trim a candidate display name; non-strings normalise to `""`. */
export function normalizeDisplayName(raw: unknown): string {
  return typeof raw === "string" ? raw.trim() : "";
}

/**
 * Validate a candidate display name and return the normalised value alongside a
 * result flag. Callers persist `value` (never the raw input) only when `ok`.
 */
export function validateDisplayName(raw: unknown): DisplayNameValidation {
  if (typeof raw !== "string") {
    return { ok: false, value: "", error: "Display name must be text." };
  }

  const value = normalizeDisplayName(raw);

  if (value.length === 0) {
    return { ok: false, value, error: "Enter a display name." };
  }

  if (value.length > DISPLAY_NAME_MAX_LENGTH) {
    return {
      ok: false,
      value,
      error: `Display name must be ${DISPLAY_NAME_MAX_LENGTH} characters or fewer.`,
    };
  }

  // C0/C1 control characters (includes newlines and tabs) would break the
  // single-line avatar/label rendering and are never legitimate here.
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(value)) {
    return {
      ok: false,
      value,
      error: "Display name can't contain line breaks or control characters.",
    };
  }

  return { ok: true, value, error: null };
}

"use client";

/**
 * F2 — `SaveStatus` (spec §3 rule 2/3).
 *
 * One status line, rendered next to the control it belongs to (never a sticky
 * bar). It renders exactly one of:
 *
 *   - `Saving…`                      while a write is in flight
 *   - `✓ Saved · Undo`               for 5 s after a successful commit
 *   - `Couldn't save — Retry`        after a failure (stays until resolved)
 *   - `Unsaved changes`              manual mode, local value differs from server
 *
 * `faded` dims the line (opacity) once `Saved` has aged past its fade delay —
 * the Undo affordance stays visible and clickable for the full Undo window.
 *
 * Presentational only: it holds no state. Wire it to `useSaveField`'s return
 * value, e.g.
 *
 *   const field = useSaveField({ initialValue, save, mode: "auto", enabled });
 *   <SaveStatus {...field} />
 */

import type { SaveFieldStatus } from "./useSaveField";

export const SAVE_STATUS_COPY = {
  saving: "Saving…",
  saved: "✓ Saved",
  undo: "Undo",
  retry: "Retry",
  error: "Couldn't save",
  dirty: "Unsaved changes",
} as const;

export interface SaveStatusProps {
  status: SaveFieldStatus;
  /** Manual mode: a local edit is not yet persisted. */
  dirty?: boolean;
  /** Show the Undo affordance (within the 5 s window). */
  canUndo?: boolean;
  /** Show the Retry affordance after a failure. */
  canRetry?: boolean;
  /** Dim the line once `Saved` has aged past its fade delay. */
  faded?: boolean;
  onUndo?: () => void;
  onRetry?: () => void;
  /** Writes are gated off (load failed) — render nothing. */
  disabled?: boolean;
  /** Extra classes for the wrapping element. */
  className?: string;
}

export default function SaveStatus({
  status,
  dirty = false,
  canUndo = false,
  canRetry = false,
  faded = false,
  onUndo,
  onRetry,
  disabled = false,
  className = "",
}: SaveStatusProps) {
  // Nothing to say when the field is idle and clean, or when writes are off.
  if (disabled) return null;
  if (status === "idle" && !dirty) return null;

  const base = [
    "inline-flex items-center gap-2 text-sm",
    faded ? "opacity-60 transition-opacity duration-500" : "transition-opacity duration-500",
    className,
  ]
    .filter(Boolean)
    .join(" ");

  if (status === "saving") {
    return (
      <span
        className={`${base} text-ast-muted`}
        role="status"
        aria-live="polite"
        data-testid="save-status"
        data-state="saving"
      >
        {SAVE_STATUS_COPY.saving}
      </span>
    );
  }

  if (status === "error") {
    return (
      <span
        className={`${base} text-red-400`}
        role="alert"
        data-testid="save-status"
        data-state="error"
      >
        {SAVE_STATUS_COPY.error} —{" "}
        <button
          type="button"
          onClick={onRetry}
          disabled={!canRetry}
          className="underline underline-offset-2 hover:text-red-300 disabled:no-underline disabled:opacity-50"
          data-testid="save-status-retry"
        >
          {SAVE_STATUS_COPY.retry}
        </button>
      </span>
    );
  }

  if (status === "saved") {
    return (
      <span
        className={`${base} text-ast-accent`}
        role="status"
        aria-live="polite"
        data-testid="save-status"
        data-state="saved"
      >
        {SAVE_STATUS_COPY.saved}
        {canUndo && (
          <>
            <span aria-hidden="true" className="text-ast-muted">
              ·
            </span>
            <button
              type="button"
              onClick={onUndo}
              className="underline underline-offset-2 text-ast-muted hover:text-ast-text"
              data-testid="save-status-undo"
            >
              {SAVE_STATUS_COPY.undo}
            </button>
          </>
        )}
      </span>
    );
  }

  // status === "idle" && dirty — manual mode, staged but unsaved.
  return (
    <span
      className={`${base} text-ast-muted`}
      role="status"
      aria-live="polite"
      data-testid="save-status"
      data-state="dirty"
    >
      {SAVE_STATUS_COPY.dirty}
    </span>
  );
}

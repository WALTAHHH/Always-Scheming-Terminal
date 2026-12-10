"use client";

/**
 * F2 — save primitives (spec §3 "One save model").
 *
 * A single, framework-agnostic controller drives every editable control on
 * /profile so they all share one set of rules:
 *
 *   1. Commit on "finish" (the caller decides when: a chip toggle, a pointer
 *      release, a blur, or an explicit Save button).
 *   2. Status next to the control: `Saving…` → `✓ Saved` (fades after 2.5 s)
 *      → `Couldn't save — Retry` (stays).
 *   3. A 5 s Undo window after a successful commit (`Saved · Undo`); Undo
 *      re-commits the previous server-confirmed value.
 *   4. Rollback on failure to the last *server-confirmed* value (never the
 *      previous local value); the attempted value is kept behind Retry.
 *   5. Writes are gated on a successful load (`enabled === false` ⇒ read-only).
 *   6. Requests per field are serialised — one in flight, the latest value wins.
 *
 * Two commit modes:
 *   - `"auto"`   — `setValue(next)` commits immediately (chips, digest toggle,
 *                  relevance level).
 *   - `"manual"` — `setValue(next)` only stages the edit and flips `dirty`;
 *                  the caller commits with `commit()` (segments, display name).
 *
 * The React hook is a thin `useSyncExternalStore` wrapper around
 * `SaveFieldController`, which is exported separately so its behaviour can be
 * unit-tested without a DOM.
 */

import { useEffect, useRef, useSyncExternalStore } from "react";

export type SaveFieldStatus = "idle" | "saving" | "saved" | "error";
export type SaveFieldMode = "auto" | "manual";

export interface UseSaveFieldOptions<T> {
  /** Server-confirmed value (the value the last successful load returned). */
  initialValue: T;
  /**
   * Persist `value`. Resolve with the server-confirmed value when the API
   * echoes one back, or with nothing (`void`) to keep the attempted value.
   * Reject to trigger rollback + Retry.
   */
  save: (value: T) => Promise<T | void>;
  /** Commit trigger model. Defaults to `"auto"`. */
  mode?: SaveFieldMode;
  /**
   * Writes are gated on a successful load (spec §3 rule 5). When `false` the
   * field is read-only: `setValue`/`commit` are no-ops and no request is made.
   * Defaults to `true`.
   */
  enabled?: boolean;
  /** Undo window after a successful commit, in ms. Defaults to 5000. */
  undoWindowMs?: number;
  /** Delay before `Saved` visually fades (Undo stays open), in ms. Defaults to 2500. */
  savedFadeMs?: number;
  /** Equality used for dirty checks / dedupe. Defaults to structural equality. */
  isEqual?: (a: T, b: T) => boolean;
}

export interface SaveFieldState<T> {
  /** Current (possibly uncommitted) local value — bind this to the control. */
  value: T;
  /** Last server-confirmed value. */
  serverValue: T;
  status: SaveFieldStatus;
  /** Human-readable failure reason, or `null`. */
  error: string | null;
  /** `true` when `value` differs from `serverValue` (enables a manual Save). */
  dirty: boolean;
  /** `true` while the `Saved · Undo` window is open. */
  canUndo: boolean;
  /** `true` when a failed write can be retried (the attempted value is kept). */
  canRetry: boolean;
  /** `true` once `Saved` should visually fade while Undo is still open. */
  faded: boolean;
}

export interface SaveField<T> extends SaveFieldState<T> {
  /** Stage a local edit. Auto mode commits it; manual mode only marks dirty. */
  setValue: (next: T) => void;
  /** Commit the current value (manual mode's explicit Save). No-op when clean. */
  commit: () => void;
  /** Re-commit the previous server-confirmed value (within the Undo window). */
  undo: () => void;
  /** Re-attempt the value that failed. */
  retry: () => void;
}

export const DEFAULT_UNDO_WINDOW_MS = 5000;
export const DEFAULT_SAVED_FADE_MS = 2500;

// Box wrapper so `T | null` never collides with a nullable `T` (e.g. T = string[]).
interface Box<T> {
  value: T;
}

/**
 * Structural equality: `Object.is` for primitives, JSON comparison for
 * arrays/objects (segments and interests are arrays, so identity equality is
 * not enough). Falls back to `false` when a value is not serialisable.
 */
export function defaultIsEqual<T>(a: T, b: T): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) {
    return false;
  }
  try {
    return JSON.stringify(a) === JSON.stringify(b);
  } catch {
    return false;
  }
}

/**
 * The pure state machine behind `useSaveField`. Owns the local value, the
 * server-confirmed value, the in-flight request chain, and the undo/fade
 * timers. No React import — safe to drive from a test.
 */
export class SaveFieldController<T> {
  private value: T;
  private serverValue: T;
  private status: SaveFieldStatus = "idle";
  private error: string | null = null;
  private canUndo = false;
  private canRetry = false;
  private faded = false;

  private save: (value: T) => Promise<T | void>;
  private mode: SaveFieldMode;
  private enabled: boolean;
  private undoWindowMs: number;
  private savedFadeMs: number;
  private isEqual: (a: T, b: T) => boolean;

  private undoValue: Box<T> | null = null;
  private attempted: Box<T> | null = null;
  /** The request currently in flight, or null. Guarantees one at a time. */
  private inFlight: Promise<void> | null = null;
  /** Latest value requested while a write is in flight (latest value wins). */
  private queued: Box<T> | null = null;

  private fadeTimer: ReturnType<typeof setTimeout> | null = null;
  private undoTimer: ReturnType<typeof setTimeout> | null = null;

  private listeners = new Set<() => void>();
  private snapshot: SaveFieldState<T>;

  constructor(options: UseSaveFieldOptions<T>) {
    this.value = options.initialValue;
    this.serverValue = options.initialValue;
    this.save = options.save;
    this.mode = options.mode ?? "auto";
    this.enabled = options.enabled ?? true;
    this.undoWindowMs = options.undoWindowMs ?? DEFAULT_UNDO_WINDOW_MS;
    this.savedFadeMs = options.savedFadeMs ?? DEFAULT_SAVED_FADE_MS;
    this.isEqual = options.isEqual ?? defaultIsEqual;
    this.snapshot = this.buildSnapshot();
  }

  // --- external-store plumbing -------------------------------------------

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): SaveFieldState<T> => this.snapshot;

  private buildSnapshot(): SaveFieldState<T> {
    return {
      value: this.value,
      serverValue: this.serverValue,
      status: this.status,
      error: this.error,
      dirty: !this.isEqual(this.value, this.serverValue),
      canUndo: this.canUndo,
      canRetry: this.canRetry,
      faded: this.faded,
    };
  }

  private emit(): void {
    this.snapshot = this.buildSnapshot();
    for (const listener of this.listeners) listener();
  }

  // --- option / lifecycle sync -------------------------------------------

  /** Keep callbacks and flags fresh without recreating the controller. */
  updateOptions(next: Partial<UseSaveFieldOptions<T>>): void {
    if (next.save) this.save = next.save;
    if (next.mode !== undefined) this.mode = next.mode;
    if (next.isEqual) this.isEqual = next.isEqual;

    if (next.enabled !== undefined && next.enabled !== this.enabled) {
      this.enabled = next.enabled;
      if (!this.enabled) {
        // Load failed / reloading: drop any queued work and every affordance
        // that would let a stale edit reach the server.
        this.clearTimers();
        this.queued = null;
        this.undoValue = null;
        this.attempted = null;
        this.canUndo = false;
        this.canRetry = false;
        this.faded = false;
        this.error = null;
        if (this.status !== "saving") this.status = "idle";
      }
      this.emit();
    }
  }

  /**
   * Adopt a freshly loaded server value. When the field is clean (no local
   * edit, no write in flight) the local value follows the server; otherwise
   * only the server baseline moves, so an in-progress edit is never clobbered.
   */
  syncServerValue(next: T): void {
    if (this.isEqual(next, this.serverValue)) return;
    if (!this.snapshot.dirty && this.status !== "saving") {
      this.reset(next);
    } else {
      this.serverValue = next;
      this.emit();
    }
  }

  /** Hard reset to a server-confirmed value (drops undo/retry and timers). */
  reset(serverValue: T): void {
    this.clearTimers();
    this.serverValue = serverValue;
    this.value = serverValue;
    this.status = "idle";
    this.error = null;
    this.canUndo = false;
    this.canRetry = false;
    this.faded = false;
    this.undoValue = null;
    this.attempted = null;
    this.queued = null;
    this.emit();
  }

  /** Release timers + listeners (call on unmount). */
  dispose(): void {
    this.clearTimers();
    this.listeners.clear();
  }

  private clearTimers(): void {
    if (this.fadeTimer) {
      clearTimeout(this.fadeTimer);
      this.fadeTimer = null;
    }
    if (this.undoTimer) {
      clearTimeout(this.undoTimer);
      this.undoTimer = null;
    }
  }

  // --- actions ------------------------------------------------------------

  setValue = (next: T): void => {
    if (!this.enabled) return;
    if (this.isEqual(next, this.value)) return;

    this.value = next;
    this.prepareForNewEdit();

    if (this.mode === "auto") {
      this.commitValue(next);
    } else {
      // Manual mode: stage the edit; `dirty` now drives the Save button.
      this.status = "idle";
      this.emit();
    }
  };

  commit = (): void => {
    if (!this.enabled) return;
    if (this.isEqual(this.value, this.serverValue)) return; // nothing to save
    this.commitValue(this.value);
  };

  undo = (): void => {
    if (!this.enabled) return;
    if (!this.canUndo || this.undoValue === null) return;
    const target = this.undoValue.value;
    this.canUndo = false;
    this.undoValue = null;
    this.clearTimers();
    this.value = target;
    this.commitValue(target); // Undo = re-commit the previous value
  };

  retry = (): void => {
    if (!this.enabled) return;
    if (this.status !== "error" || !this.canRetry || this.attempted === null) return;
    const target = this.attempted.value;
    this.value = target; // re-surface the attempted value optimistically
    this.commitValue(target);
  };

  // --- internals ----------------------------------------------------------

  private prepareForNewEdit(): void {
    this.clearTimers();
    this.canUndo = false;
    this.canRetry = false;
    this.faded = false;
    this.undoValue = null;
    this.error = null;
  }

  private commitValue(value: T): void {
    if (!this.enabled) return;
    this.prepareForNewEdit();
    this.attempted = { value };

    if (this.inFlight) {
      // Serialise: never start a second request; the in-flight write drains
      // the queue with the latest value when it settles.
      this.queued = { value };
      this.status = "saving";
      this.emit();
      return;
    }

    this.runWrite(value);
  }

  private runWrite(value: T): void {
    this.clearTimers();
    this.canUndo = false;
    this.faded = false;
    this.undoValue = null;
    this.error = null;
    this.status = "saving";
    this.emit();

    // Invoke save() synchronously so callers observe the request immediately;
    // any synchronous throw becomes a rejected promise handled the same way.
    let result: Promise<T | void>;
    try {
      result = this.save(value);
    } catch (err) {
      result = Promise.reject(err);
    }

    const promise = result
      .then((serverValue) => this.onSuccess(value, serverValue))
      .catch((err) => this.onError(value, err))
      .finally(() => {
        this.inFlight = null;
        if (this.queued !== null) {
          const next = this.queued.value;
          this.queued = null;
          this.runWrite(next);
        }
      });

    this.inFlight = promise;
  }

  private onSuccess(attemptedValue: T, serverValue: T | void): void {
    const confirmed = (serverValue === undefined ? attemptedValue : serverValue) as T;
    const previousConfirmed = this.serverValue;

    this.serverValue = confirmed;
    // Only adopt the confirmed value when the local value has not moved on
    // (e.g. a newer edit is already queued behind this write). Otherwise the
    // newer local value would be clobbered by a stale response.
    if (this.isEqual(this.value, attemptedValue)) {
      this.value = confirmed;
    }
    this.attempted = null;
    this.error = null;
    this.canRetry = false;
    this.status = "saved";
    this.faded = false;

    // Only offer Undo when there is a different previous value to go back to.
    if (!this.isEqual(previousConfirmed, confirmed)) {
      this.undoValue = { value: previousConfirmed };
      this.canUndo = true;
      this.startFadeTimer();
      this.startUndoTimer();
    } else {
      this.undoValue = null;
      this.canUndo = false;
    }

    this.emit();
  }

  private onError(attemptedValue: T, err: unknown): void {
    // Roll back to the last SERVER-CONFIRMED value, not the previous local one —
    // but only when the local value is still the one that failed, so a newer
    // queued edit is never clobbered by a stale failure.
    if (this.isEqual(this.value, attemptedValue)) {
      this.value = this.serverValue;
    }
    this.attempted = { value: attemptedValue }; // kept behind Retry
    this.canRetry = true;
    this.canUndo = false;
    this.undoValue = null;
    this.faded = false;
    this.status = "error";
    this.error = err instanceof Error ? err.message : "Couldn't save";
    this.clearTimers();
    this.emit();
  }

  private startFadeTimer(): void {
    if (this.fadeTimer) clearTimeout(this.fadeTimer);
    this.fadeTimer = setTimeout(() => {
      this.fadeTimer = null;
      if (this.status === "saved") {
        this.faded = true;
        this.emit();
      }
    }, this.savedFadeMs);
  }

  private startUndoTimer(): void {
    if (this.undoTimer) clearTimeout(this.undoTimer);
    this.undoTimer = setTimeout(() => {
      this.undoTimer = null;
      this.canUndo = false;
      this.undoValue = null;
      this.faded = false;
      if (this.status === "saved") this.status = "idle";
      this.emit();
    }, this.undoWindowMs);
  }
}

/**
 * React binding for `SaveFieldController`. Returns the current state plus the
 * four actions; the controller instance is stable for the component's life.
 */
export function useSaveField<T>(options: UseSaveFieldOptions<T>): SaveField<T> {
  const controllerRef = useRef<SaveFieldController<T> | null>(null);
  if (controllerRef.current === null) {
    controllerRef.current = new SaveFieldController<T>(options);
  }
  const controller = controllerRef.current;

  const { save, mode, enabled, isEqual, initialValue } = options;

  // Keep callbacks/flags fresh without recreating the store.
  useEffect(() => {
    controller.updateOptions({ save, mode, enabled, isEqual });
  }, [controller, save, mode, enabled, isEqual]);

  // Adopt a server value that arrived after mount (e.g. the preferences GET
  // resolving). No-ops when it matches the current baseline, so a caller that
  // passes a fresh array literal each render cannot cause an update loop.
  useEffect(() => {
    controller.syncServerValue(initialValue);
  }, [controller, initialValue]);

  useEffect(() => () => controller.dispose(), [controller]);

  const state = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
    controller.getSnapshot
  );

  return {
    ...state,
    setValue: controller.setValue,
    commit: controller.commit,
    undo: controller.undo,
    retry: controller.retry,
  };
}

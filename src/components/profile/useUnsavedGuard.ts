"use client";

/**
 * F3 — unsaved-changes guard (spec §3 "Unsaved-changes guard (P0-2)").
 *
 * Display name and segments are the two explicit-Save controls (Matt, Dec 10:
 * keep the visible "Save preferences" button for segments and an explicit Save
 * for display name). Their edits live only in local state until the user hits
 * Save, so leaving the page silently discards them. This hook blocks the two
 * ways a user can leave while those edits are pending:
 *
 *   1. Hard navigation (tab close, reload, typed URL, external link) — via a
 *      `beforeunload` listener. Modern browsers show their own generic prompt;
 *      calling `preventDefault()` (plus the legacy `returnValue`) is what arms
 *      it.
 *   2. In-app client-side navigation — Next's app router has no supported
 *      route-block API, so we intercept click in the capture phase on any
 *      `<a href>` inside the page and ask for confirmation before letting the
 *      Link's own handler run.
 *
 * The guard is ONLY installed while an edit is pending: the React hook attaches
 * the listeners when `isDirty` flips true and removes them the moment it flips
 * back, so a page with nothing unsaved pays no cost and never prompts. Reads
 * are DOM-free via the exported `UnsavedGuard` class so its behaviour can be
 * unit-tested without jsdom.
 *
 * What is NOT covered: committed autosave controls (chips, digest toggle,
 * relevance level) — those persist on their own, so they never need a guard
 * (spec §3: "No guard for committed toggles").
 */

import { useEffect, useRef } from "react";

/** Prompt shown before an unsaved edit is discarded by leaving the page. */
export const UNSAVED_GUARD_MESSAGE =
  "You have unsaved changes. Leave anyway?";

// --- minimal DOM shapes (lets the controller be unit-tested with fakes) -----

export interface BeforeUnloadLike {
  preventDefault: () => void;
  returnValue?: unknown;
}

export interface MouseLike {
  target: unknown;
  button?: number;
  metaKey?: boolean;
  ctrlKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
  defaultPrevented?: boolean;
  preventDefault: () => void;
  stopPropagation: () => void;
}

export type BeforeUnloadListener = (event: BeforeUnloadLike) => void;
export type ClickListener = (event: MouseLike) => void;

export interface WindowLike {
  addEventListener(type: "beforeunload", listener: BeforeUnloadListener): void;
  removeEventListener(type: "beforeunload", listener: BeforeUnloadListener): void;
}

export interface DocumentLike {
  addEventListener(
    type: "click",
    listener: ClickListener,
    capture?: boolean
  ): void;
  removeEventListener(
    type: "click",
    listener: ClickListener,
    capture?: boolean
  ): void;
}

export interface UnsavedGuardOptions {
  /** Re-read on every event: `true` while an explicit-Save edit is pending. */
  isDirty: () => boolean;
  /** Confirmation copy. Defaults to `UNSAVED_GUARD_MESSAGE`. */
  message?: string;
  /** Confirmer. Defaults to `window.confirm` when available, else allow. */
  confirm?: (message: string) => boolean;
  /** Window-like target for the `beforeunload` listener. */
  win?: WindowLike | null;
  /** Document-like target for the click listener. */
  doc?: DocumentLike | null;
}

interface AnchorLike {
  getAttribute?: (name: string) => string | null;
}

/** Walk up from the click target to the nearest `<a href>` element. */
function findAnchor(target: unknown): AnchorLike | null {
  if (!target || typeof target !== "object") return null;
  const el = target as { closest?: (selector: string) => unknown };
  if (typeof el.closest !== "function") return null;
  const anchor = el.closest("a[href]");
  return anchor && typeof anchor === "object" ? (anchor as AnchorLike) : null;
}

/**
 * A new-tab / download link never navigates the current document, so leaving
 * it alone is safe — the user keeps the page (and its unsaved edits).
 */
function opensInNewContext(anchor: AnchorLike): boolean {
  if (typeof anchor.getAttribute !== "function") return false;
  if (anchor.getAttribute("target") === "_blank") return true;
  if (anchor.getAttribute("download") !== null) return true;
  return false;
}

/** Only an unmodified left-click starts a same-document navigation. */
function isPlainLeftClick(event: MouseLike): boolean {
  if (event.button !== undefined && event.button !== 0) return false;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
    return false;
  }
  return true;
}

function defaultConfirm(message: string): boolean {
  if (typeof window !== "undefined" && typeof window.confirm === "function") {
    return window.confirm(message);
  }
  // No confirmer available (e.g. SSR): never silently trap the user.
  return true;
}

/**
 * Framework-agnostic guard. `attach()` while dirty, `detach()` when clean.
 * Both handlers re-check `isDirty()` so a stale listener can never block once
 * the edit has been saved.
 */
export class UnsavedGuard {
  private readonly isDirty: () => boolean;
  private readonly message: string;
  private readonly confirm: (message: string) => boolean;
  private readonly win: WindowLike | null;
  private readonly doc: DocumentLike | null;
  private attached = false;

  constructor(options: UnsavedGuardOptions) {
    this.isDirty = options.isDirty;
    this.message = options.message ?? UNSAVED_GUARD_MESSAGE;
    this.confirm = options.confirm ?? defaultConfirm;
    this.win = options.win ?? null;
    this.doc = options.doc ?? null;
  }

  /** `true` while the listeners are installed AND an edit is still pending. */
  isActive(): boolean {
    return this.attached && this.isDirty();
  }

  attach(): void {
    if (this.attached) return;
    this.win?.addEventListener("beforeunload", this.handleBeforeUnload);
    // Capture phase so the guard runs before Next's Link handler and can
    // cancel the navigation the Link would otherwise perform.
    this.doc?.addEventListener("click", this.handleClick, true);
    this.attached = true;
  }

  detach(): void {
    if (!this.attached) return;
    this.win?.removeEventListener("beforeunload", this.handleBeforeUnload);
    // Must pass the same capture flag used in attach(): the DOM matches a
    // listener by (type, callback, capture), so removing the capture-phase
    // click listener without `true` is a silent no-op that leaks it — it would
    // stay armed on `document` after the edit is saved and across route
    // changes, and a later click could re-trigger a stale guard.
    this.doc?.removeEventListener("click", this.handleClick, true);
    this.attached = false;
  }

  handleBeforeUnload = (event: BeforeUnloadLike): void => {
    if (!this.isDirty()) return;
    // Arming the native "leave site?" prompt: preventDefault() is the modern
    // hook, returnValue is the legacy fallback the spec/QA may look for.
    event.preventDefault();
    event.returnValue = this.message;
  };

  handleClick = (event: MouseLike): void => {
    if (!this.isDirty()) return;
    if (event.defaultPrevented === true) return;
    if (!isPlainLeftClick(event)) return;
    const anchor = findAnchor(event.target);
    if (!anchor) return;
    if (opensInNewContext(anchor)) return;
    if (!this.confirm(this.message)) {
      event.preventDefault();
      event.stopPropagation();
    }
  };
}

/**
 * React binding. Installs the guard only while `isDirty`; tears it down as soon
 * as the pending edit is saved. `isDirty` doubles as the effect dependency, so
 * the guard is live for exactly the window in which an edit can be lost.
 */
export function useUnsavedGuard(
  isDirty: boolean,
  options?: { message?: string; confirm?: (message: string) => boolean }
): void {
  const message = options?.message ?? UNSAVED_GUARD_MESSAGE;
  const confirm = options?.confirm;
  const isDirtyRef = useRef(isDirty);
  isDirtyRef.current = isDirty;

  useEffect(() => {
    if (!isDirty) return;
    if (typeof window === "undefined" || typeof document === "undefined") return;

    const guard = new UnsavedGuard({
      isDirty: () => isDirtyRef.current,
      message,
      confirm: confirm ?? ((m: string) => window.confirm(m)),
      win: window as unknown as WindowLike,
      doc: document as unknown as DocumentLike,
    });
    guard.attach();
    return () => guard.detach();
    // `confirm` is stable enough for a guard; re-running on it is harmless.
  }, [isDirty, message, confirm]);
}

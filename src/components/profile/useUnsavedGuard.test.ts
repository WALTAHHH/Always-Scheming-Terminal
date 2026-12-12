/// <reference types="vitest" />
/// @vitest-environment node

/**
 * F3 — unsaved-changes guard (spec §3, P0-2).
 *
 * Exercises `UnsavedGuard` directly against fake window/document targets (no
 * jsdom needed), then source-asserts the React binding and the page wiring.
 */

import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

import {
  UnsavedGuard,
  UNSAVED_GUARD_MESSAGE,
  type BeforeUnloadLike,
  type DocumentLike,
  type MouseLike,
  type WindowLike,
} from "./useUnsavedGuard";

// --- fakes -----------------------------------------------------------------

type Listener = (event: unknown) => void;

class FakeTarget {
  listeners: Record<string, Listener[]> = {};

  addEventListener(type: string, listener: Listener): void {
    (this.listeners[type] ??= []).push(listener);
  }

  removeEventListener(type: string, listener: Listener): void {
    this.listeners[type] = (this.listeners[type] ?? []).filter(
      (l) => l !== listener
    );
  }

  dispatch(type: string, event: unknown): void {
    for (const l of this.listeners[type] ?? []) l(event);
  }

  count(type: string): number {
    return (this.listeners[type] ?? []).length;
  }
}

function beforeUnloadEvent() {
  return {
    prevented: false,
    returnValue: undefined as unknown,
    preventDefault() {
      this.prevented = true;
    },
  };
}

function clickEvent(target: unknown, overrides: Partial<MouseLike> = {}) {
  return {
    target,
    button: 0,
    prevented: false,
    stopped: false,
    preventDefault() {
      this.prevented = true;
    },
    stopPropagation() {
      this.stopped = true;
    },
    ...overrides,
  };
}

function anchor(attrs: Record<string, string> = {}) {
  return {
    getAttribute: (name: string) => (name in attrs ? attrs[name] : null),
  };
}

function clickableAnchor(attrs: Record<string, string> = {}) {
  const a = anchor(attrs);
  return { closest: (selector: string) => (selector === "a[href]" ? a : null) };
}

function makeGuard(
  isDirty: () => boolean,
  opts: {
    win?: FakeTarget;
    doc?: FakeTarget;
    confirm?: (m: string) => boolean;
    message?: string;
  } = {}
) {
  const win = opts.win ?? new FakeTarget();
  const doc = opts.doc ?? new FakeTarget();
  const confirm = opts.confirm ?? vi.fn(() => false);
  const guard = new UnsavedGuard({
    isDirty,
    message: opts.message,
    confirm,
    win: win as unknown as WindowLike,
    doc: doc as unknown as DocumentLike,
  });
  return { guard, win, doc, confirm };
}

// --- beforeunload ----------------------------------------------------------

describe("UnsavedGuard — beforeunload", () => {
  it("arms the native prompt only while dirty", () => {
    let dirty = false;
    const { guard, win } = makeGuard(() => dirty);
    guard.attach();

    const clean = beforeUnloadEvent();
    win.dispatch("beforeunload", clean);
    expect(clean.prevented).toBe(false);

    dirty = true;
    const dirtyEvent = beforeUnloadEvent();
    win.dispatch("beforeunload", dirtyEvent);
    expect(dirtyEvent.prevented).toBe(true);
    expect(dirtyEvent.returnValue).toBe(UNSAVED_GUARD_MESSAGE);
  });

  it("uses a custom message when provided", () => {
    const { guard, win } = makeGuard(() => true, {
      message: "Custom leave prompt",
    });
    guard.attach();
    const e = beforeUnloadEvent();
    win.dispatch("beforeunload", e);
    expect(e.returnValue).toBe("Custom leave prompt");
  });
});

// --- link intercept --------------------------------------------------------

describe("UnsavedGuard — in-app link intercept", () => {
  it("does nothing when clean", () => {
    const { guard, win, doc, confirm } = makeGuard(() => false);
    guard.attach();
    const e = clickEvent(clickableAnchor());
    doc.dispatch("click", e);
    expect(confirm).not.toHaveBeenCalled();
    expect(e.prevented).toBe(false);
  });

  it("confirms and blocks a dirty navigation when the user declines", () => {
    const { guard, doc, confirm } = makeGuard(() => true, {
      confirm: vi.fn(() => false),
    });
    guard.attach();
    const e = clickEvent(clickableAnchor({ href: "/" }));
    doc.dispatch("click", e);

    expect(confirm).toHaveBeenCalledWith(UNSAVED_GUARD_MESSAGE);
    expect(e.prevented).toBe(true);
    expect(e.stopped).toBe(true);
  });

  it("lets the navigation through when the user confirms", () => {
    const { guard, doc } = makeGuard(() => true, { confirm: () => true });
    guard.attach();
    const e = clickEvent(clickableAnchor());
    doc.dispatch("click", e);
    expect(e.prevented).toBe(false);
    expect(e.stopped).toBe(false);
  });

  it("ignores clicks that are not on an anchor", () => {
    const { guard, doc, confirm } = makeGuard(() => true);
    guard.attach();
    const e = clickEvent({ closest: () => null });
    doc.dispatch("click", e);
    expect(confirm).not.toHaveBeenCalled();
    expect(e.prevented).toBe(false);
  });

  it("ignores modified clicks (new tab / window semantics)", () => {
    for (const key of ["metaKey", "ctrlKey", "shiftKey", "altKey"] as const) {
      const { guard, doc, confirm } = makeGuard(() => true);
      guard.attach();
      const e = clickEvent(clickableAnchor(), { [key]: true });
      doc.dispatch("click", e);
      expect(confirm, key).not.toHaveBeenCalled();
      expect(e.prevented).toBe(false);
    }
  });

  it("ignores non-left clicks", () => {
    const { guard, doc, confirm } = makeGuard(() => true);
    guard.attach();
    const e = clickEvent(clickableAnchor(), { button: 1 });
    doc.dispatch("click", e);
    expect(confirm).not.toHaveBeenCalled();
  });

  it("ignores links that open a new context (target=_blank / download)", () => {
    const blank = makeGuard(() => true);
    blank.guard.attach();
    const e1 = clickEvent(clickableAnchor({ target: "_blank" }));
    blank.doc.dispatch("click", e1);
    expect(blank.confirm).not.toHaveBeenCalled();
    expect(e1.prevented).toBe(false);

    const dl = makeGuard(() => true);
    dl.guard.attach();
    const e2 = clickEvent(clickableAnchor({ download: "" }));
    dl.doc.dispatch("click", e2);
    expect(dl.confirm).not.toHaveBeenCalled();
  });

  it("does not re-block a click another handler already prevented", () => {
    const { guard, doc, confirm } = makeGuard(() => true);
    guard.attach();
    const e = clickEvent(clickableAnchor(), { defaultPrevented: true });
    doc.dispatch("click", e);
    expect(confirm).not.toHaveBeenCalled();
  });

  it("re-checks isDirty so a stale listener never blocks after a save", () => {
    let dirty = true;
    const { guard, doc, confirm } = makeGuard(() => dirty);
    guard.attach();
    dirty = false; // the edit was saved, listener not yet detached
    const e = clickEvent(clickableAnchor());
    doc.dispatch("click", e);
    expect(confirm).not.toHaveBeenCalled();
    expect(e.prevented).toBe(false);
  });
});

// --- attach / detach lifecycle --------------------------------------------

describe("UnsavedGuard — lifecycle", () => {
  it("registers one beforeunload + one click (capture) listener on attach", () => {
    const addWin = vi.fn();
    const addDoc = vi.fn();
    const guard = new UnsavedGuard({
      isDirty: () => true,
      win: { addEventListener: addWin, removeEventListener: vi.fn() } as unknown as WindowLike,
      doc: { addEventListener: addDoc, removeEventListener: vi.fn() } as unknown as DocumentLike,
    });
    guard.attach();
    expect(addWin).toHaveBeenCalledTimes(1);
    expect(addWin.mock.calls[0][0]).toBe("beforeunload");
    expect(addDoc).toHaveBeenCalledTimes(1);
    expect(addDoc.mock.calls[0][0]).toBe("click");
    expect(addDoc.mock.calls[0][2]).toBe(true); // capture phase
  });

  it("is idempotent — attach() twice installs one listener; detach() removes it", () => {
    const win = new FakeTarget();
    const doc = new FakeTarget();
    const { guard } = makeGuard(() => true, { win, doc });
    guard.attach();
    guard.attach();
    expect(win.count("beforeunload")).toBe(1);
    expect(doc.count("click")).toBe(1);
    guard.detach();
    expect(win.count("beforeunload")).toBe(0);
    expect(doc.count("click")).toBe(0);
  });

  it("isActive() is true only while attached AND dirty", () => {
    let dirty = false;
    const { guard } = makeGuard(() => dirty);
    expect(guard.isActive()).toBe(false); // not attached
    guard.attach();
    expect(guard.isActive()).toBe(false); // attached but clean
    dirty = true;
    expect(guard.isActive()).toBe(true);
    guard.detach();
    expect(guard.isActive()).toBe(false);
  });
});

// --- React binding + page wiring (source assertions) -----------------------

describe("useUnsavedGuard — React binding (source assertions)", () => {
  const src = readFileSync(
    path.resolve(__dirname, "useUnsavedGuard.ts"),
    "utf-8"
  );

  it("exports the hook and a pure UnsavedGuard controller", () => {
    expect(src).toContain("export function useUnsavedGuard(");
    expect(src).toContain("export class UnsavedGuard");
    expect(src).toContain("export const UNSAVED_GUARD_MESSAGE");
  });

  it("installs the guard only while dirty and detaches on cleanup", () => {
    expect(src).toContain("if (!isDirty) return;");
    expect(src).toContain("guard.attach();");
    expect(src).toMatch(/return \(\) => guard\.detach\(\)/);
  });

  it("guards SSR by checking for window/document before attaching", () => {
    expect(src).toContain('typeof window === "undefined"');
    expect(src).toContain('typeof document === "undefined"');
  });

  it("uses beforeunload and a capture-phase click listener", () => {
    expect(src).toContain('addEventListener("beforeunload"');
    expect(src).toContain('addEventListener("click", this.handleClick, true)');
  });
});

describe("Profile page — unsaved guard wiring (F3)", () => {
  const src = readFileSync(
    path.resolve(__dirname, "../../app/profile/page.tsx"),
    "utf-8"
  );

  it("imports and calls the guard hook", () => {
    expect(src).toContain(
      'import { useUnsavedGuard } from "@/components/profile/useUnsavedGuard"'
    );
    expect(src).toMatch(/useUnsavedGuard\(/);
  });

  it("derives dirtiness from display name and segments only", () => {
    // Display-name dirty: local value differs from the server-confirmed name.
    // F4 tracks the last server-confirmed name explicitly in `savedDisplayName`
    // (its rollback baseline), so the comparison is against that — the value
    // `profile.display_name` mirrors — rather than the profile object.
    expect(src).toMatch(
      /const displayNameDirty\s*=\s*displayName\s*!==\s*savedDisplayName/
    );
    // Combined gate feeds the hook.
    expect(src).toMatch(
      /useUnsavedGuard\((displayNameDirty\s*\|\|\s*segmentsDirty|[A-Za-z]+)\)/
    );
  });

  it("reuses the existing segmentsDirty derivation", () => {
    expect(src).toContain("const segmentsDirty");
    expect(src).toContain("useUnsavedGuard(unsavedEdits)");
  });
});

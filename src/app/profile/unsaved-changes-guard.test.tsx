/// <reference types="vitest" />
/**
 * F3 — unsaved-changes guard (spec §3, P0-2). Page-level regression test.
 *
 * Derived from the QA spec at
 * `audit/profile/q3/findings/unsaved-changes-guard.test.ts` and the "Unsaved
 * Changes Guard (F3)" section of `audit/profile/q3/findings.md`, which reported
 * the guard not firing on (a) page reload/close (beforeunload) and (b) clicking
 * an internal link while the form is dirty.
 *
 * Unlike the source-assertion tests in `useUnsavedGuard.test.ts`, this test
 * renders the REAL `ProfilePage` against a jsdom document, drives a real edit
 * through the display-name input, and asserts the guard actually arms:
 *
 *   1. dirty  → a `beforeunload` listener is registered and a real
 *               `beforeunload` event is cancelled (native "Leave site?" prompt).
 *   2. dirty  → an internal anchor click is intercepted in the capture phase and
 *               cancelled when the user declines the confirm.
 *   3. clean  → no guard is installed; navigation proceeds untouched.
 *   4. saving → the guard tears itself down once the edit is committed.
 *
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";

// A single stable router object: returning a fresh object from `useRouter()` on
// every render would change the page's load-effect dependency (`[router,
// supabase, reloadKey]`) each render and loop forever.
const stableRouter = {
  push: vi.fn(),
  replace: vi.fn(),
  refresh: vi.fn(),
  prefetch: vi.fn(),
};
vi.mock("next/navigation", () => ({
  useRouter: () => stableRouter,
  usePathname: () => "/profile",
  useSearchParams: () => new URLSearchParams(),
}));

// The page imports the Supabase browser client; stub it so the load effect
// resolves a session without touching a real client.
vi.mock("@/lib/supabase", () => ({
  createAuthBrowserClient: () => ({
    auth: {
      getSession: async () => ({
        data: { session: { user: { email: "tester@example.com" } } },
      }),
      signOut: async () => {},
    },
  }),
}));

import ProfilePage from "./page";

// React 19 refuses to run `act()` unless the test opts in to the act environment.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

const SAVED_NAME = "tester";

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

/** Minimal JSON body for GET /api/user/preferences that loads as 'ready'. */
function preferencesPayload() {
  return {
    profile: { display_name: SAVED_NAME, subscription_tier: "free" },
    preferences: { interests: [], segments: [] },
  };
}

/** Set a controlled input's value the way React's synthetic `onChange` expects. */
function setInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    "value"
  )!.set!;
  setter.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function countCalls(spy: ReturnType<typeof vi.spyOn>, type: string) {
  return spy.mock.calls.filter((call) => call[0] === type).length;
}

describe("F3 — unsaved-changes guard (page integration)", () => {
  let container: HTMLDivElement;
  let root: Root;
  let addWindowSpy: ReturnType<typeof vi.spyOn>;
  let removeWindowSpy: ReturnType<typeof vi.spyOn>;
  let addDocSpy: ReturnType<typeof vi.spyOn>;
  let removeDocSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    (globalThis as { fetch?: unknown }).fetch = vi.fn(async () => ({
      ok: true,
      json: async () => preferencesPayload(),
    }));

    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);

    addWindowSpy = vi.spyOn(window, "addEventListener");
    removeWindowSpy = vi.spyOn(window, "removeEventListener");
    addDocSpy = vi.spyOn(document, "addEventListener");
    removeDocSpy = vi.spyOn(document, "removeEventListener");
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
  });

  /** Render the page and wait until preferences have loaded ('ready'). */
  async function mountReadyPage() {
    await act(async () => {
      root.render(React.createElement(ProfilePage));
      await flush();
      await flush();
      await flush();
    });
    const input = document.getElementById(
      "identity-display-name"
    ) as HTMLInputElement | null;
    expect(input, "display-name input rendered after load").not.toBeNull();
    return input!;
  }

  /** Make the display name dirty (an explicit-Save edit) and settle the render. */
  async function makeDirty(input: HTMLInputElement, value = "tester-edit") {
    await act(async () => {
      setInputValue(input, value);
      await flush();
    });
  }

  it("(1) arms the beforeunload prompt when dirty and cancels the event", async () => {
    const input = await mountReadyPage();

    // Clean: no hard-navigation guard installed.
    expect(countCalls(addWindowSpy, "beforeunload")).toBe(0);

    await makeDirty(input);

    // Dirty: the hook installed exactly one beforeunload listener.
    expect(countCalls(addWindowSpy, "beforeunload")).toBe(1);

    // A real beforeunload event must be cancelled so the browser shows its
    // "Leave site?" prompt instead of discarding the edits.
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });

  it("(2) intercepts and blocks an internal anchor click while dirty", async () => {
    const input = await mountReadyPage();
    await makeDirty(input);

    // The guard installs its click interceptor in the capture phase so it runs
    // before Next's Link handler.
    const captureClick = addDocSpy.mock.calls.find(
      (call) => call[0] === "click" && call[2] === true
    );
    expect(captureClick, "capture-phase click listener registered").toBeTruthy();

    const anchor = document.querySelector(
      'a[href="#interests"]'
    ) as HTMLAnchorElement | null;
    expect(anchor, "internal anchor-rail link present").not.toBeNull();

    // User declines the confirm → navigation must be cancelled.
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(false);
    const blocked = new MouseEvent("click", {
      bubbles: true,
      cancelable: true,
      button: 0,
    });
    anchor!.dispatchEvent(blocked);
    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(blocked.defaultPrevented).toBe(true);

    // User accepts → navigation proceeds untouched.
    confirmSpy.mockReturnValue(true);
    const allowed = new MouseEvent("click", {
      bubbles: true,
      cancelable: true,
      button: 0,
    });
    anchor!.dispatchEvent(allowed);
    expect(confirmSpy).toHaveBeenCalledTimes(2);
    expect(allowed.defaultPrevented).toBe(false);
  });

  it("(3) installs no guard and does not intercept clicks when clean", async () => {
    await mountReadyPage();

    expect(countCalls(addWindowSpy, "beforeunload")).toBe(0);

    const confirmSpy = vi.spyOn(window, "confirm");
    const anchor = document.querySelector(
      'a[href="#interests"]'
    ) as HTMLAnchorElement;
    const event = new MouseEvent("click", {
      bubbles: true,
      cancelable: true,
      button: 0,
    });
    anchor.dispatchEvent(event);

    expect(confirmSpy).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });

  it("(4) tears the guard down once the edit is reverted to the saved value", async () => {
    const input = await mountReadyPage();
    await makeDirty(input);
    expect(countCalls(addWindowSpy, "beforeunload")).toBe(1);

    // Revert the field to the last server-confirmed name → clean again.
    await act(async () => {
      setInputValue(input, SAVED_NAME);
      await flush();
    });

    expect(countCalls(removeWindowSpy, "beforeunload")).toBeGreaterThanOrEqual(1);

    // The capture-phase click listener must be removed with the SAME capture
    // flag it was added with — the DOM matches listeners by
    // (type, callback, capture), so removing without `true` silently leaks it.
    const clickRemoval = removeDocSpy.mock.calls.find(
      (call) => call[0] === "click"
    );
    expect(clickRemoval, "click listener removed on detach").toBeTruthy();
    expect(clickRemoval![2]).toBe(true);

    // With the guard detached, a beforeunload event is no longer cancelled…
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);

    // …and a click no longer prompts.
    const confirmSpy = vi.spyOn(window, "confirm");
    const anchor = document.querySelector(
      'a[href="#interests"]'
    ) as HTMLAnchorElement;
    anchor.dispatchEvent(
      new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 })
    );
    expect(confirmSpy).not.toHaveBeenCalled();
  });
});

// @vitest-environment jsdom
/// <reference types="vitest" />

/**
 * P0-1 / audit §6c — deterministic coverage for the /profile *loading* state.
 *
 * Talib's browser (CDP) card t_ac52b84c timed out on this scenario; the browser
 * is the wrong tool for a race this tight, so this test settles the question in
 * a real DOM. With GET /api/user/preferences held pending on an unresolved
 * promise, it proves the spec §6c "loading" contract:
 *
 *   (1) the loading skeleton renders while the GET is in flight;
 *   (2) no control that would imply real saved data (Save / "Save preferences",
 *       the display-name field) is present/interactive as a saved default while
 *       loading — the "never show defaults as real data" invariant;
 *   (3) no write (PATCH/PUT/POST) to /api/user/preferences is issued while
 *       loading;
 *   (4) once the GET resolves with data, the skeleton disappears and the
 *       server values hydrate into the form.
 *
 * Mirrors load-error-banner.test.tsx: same next/navigation + supabase mocks and
 * the same no-@testing-library render helper (the repo does not depend on RTL —
 * see WatchlistUi.test.ts), using jsdom + react-dom/client + React.act directly.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";

// React 19 requires this flag for act() outside of RTL.
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// The page + Header pull the App Router hooks; there is no router in jsdom.
// The router object MUST be referentially stable: the page's load effect lists
// `router` in its deps, so a fresh object per render would re-run the effect
// forever. vi.mock factories are hoisted above module init, so the stable
// object is created via vi.hoisted.
const { stableRouter } = vi.hoisted(() => ({
  stableRouter: {
    push: () => {},
    replace: () => {},
    refresh: () => {},
    prefetch: () => {},
  },
}));
vi.mock("next/navigation", () => ({
  useRouter: () => stableRouter,
  usePathname: () => "/profile",
  useSearchParams: () => new URLSearchParams(),
}));

// Mock the Supabase browser client so a session is always present and the page
// never constructs a real client.
vi.mock("@/lib/supabase", () => ({
  createAuthBrowserClient: () => ({
    auth: {
      getSession: async () => ({
        data: {
          session: { user: { email: "ada@example.com" } },
        },
      }),
      signOut: async () => {},
    },
  }),
}));

import ProfilePage from "@/app/profile/page";

// --- fetch mock with a controllable pending GET --------------------------

interface Call {
  url: string;
  method: string;
}

const calls: Call[] = [];

const SERVER_PAYLOAD = {
  preferences: {
    interests: ["AI"],
    segments: ["tech"],
    watchlist_min_score: 0.75,
  },
  profile: { display_name: "Ada" },
};

// Set by installFetchMock so a test can resolve the held GET on demand.
let releasePrefsGet: () => void = () => {
  throw new Error("releasePrefsGet not initialised");
};

function jsonResponse(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

function installFetchMock() {
  calls.length = 0;

  // A promise the test resolves explicitly — keeps the GET "in flight".
  let resolveHeld: (value: unknown) => void;
  const heldGet = new Promise((resolve) => {
    resolveHeld = resolve;
  });
  releasePrefsGet = () => resolveHeld(jsonResponse(SERVER_PAYLOAD));

  const mock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    const method = (init?.method ?? "GET").toUpperCase();
    calls.push({ url, method });

    if (url.includes("/api/user/preferences")) {
      if (method === "GET") {
        // Pending until the test releases it.
        return heldGet;
      }
      // Any write succeeds; assertions below guard that NO write happens while
      // the load is still in flight.
      return jsonResponse({ success: true });
    }

    // Everything else (TickerBar entities, watchlist, …) is a benign empty 200.
    return jsonResponse({ data: [], entity_ids: [], count: 0 });
  });
  (globalThis as unknown as { fetch: unknown }).fetch = mock;
  return mock;
}

// --- minimal RTL-equivalent render helper --------------------------------

let container: HTMLDivElement;
let root: Root;

function render(ui: React.ReactElement) {
  container = document.createElement("div");
  document.body.appendChild(container);
  act(() => {
    root = createRoot(container);
    root.render(ui);
  });
}

function unmount() {
  act(() => {
    root?.unmount();
  });
  container?.remove();
}

async function flush() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

async function waitFor(assert: () => void, timeout = 3000) {
  const start = Date.now();
  let lastErr: unknown;
  for (;;) {
    try {
      assert();
      return;
    } catch (err) {
      lastErr = err;
    }
    if (Date.now() - start > timeout) throw lastErr;
    await flush();
  }
}

function byTestId(id: string): HTMLElement | null {
  return container.querySelector(`[data-testid="${id}"]`);
}

function buttonByText(text: string): HTMLButtonElement | null {
  return (
    Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === text
    ) ?? null
  );
}

// -------------------------------------------------------------------------

describe("/profile — loading state shows a skeleton and never defaults as data", () => {
  beforeEach(() => {
    installFetchMock();
  });

  afterEach(() => {
    unmount();
    vi.restoreAllMocks();
  });

  it("(1) renders the loading skeleton while the preferences GET is pending", async () => {
    render(<ProfilePage />);

    // The skeleton is the very first paint (getInitialLoadState() === 'loading').
    expect(byTestId("profile-skeleton")).not.toBeNull();

    // It survives the async getSession() resolving and the GET still hanging.
    await flush();
    await flush();
    expect(byTestId("profile-skeleton")).not.toBeNull();

    // A pending load is NOT an error and NOT ready — no banner, no form.
    expect(byTestId("load-error-banner")).toBeNull();
  });

  it("(2) exposes no Save controls or prefilled fields while loading", async () => {
    render(<ProfilePage />);

    await flush();
    await flush();

    // The write-affordances must not be on screen as if the (empty) defaults
    // were the user's saved data.
    expect(buttonByText("Save")).toBeNull();
    expect(buttonByText("Save preferences")).toBeNull();
    expect(container.querySelector("#identity-display-name")).toBeNull();
    expect(container.querySelector("#identity-email")).toBeNull();
    // No interactive form controls at all while loading.
    expect(container.querySelectorAll("input")).toHaveLength(0);
  });

  it("(3) issues NO PATCH/PUT/POST to /api/user/preferences while loading", async () => {
    render(<ProfilePage />);

    await flush();
    await flush();

    const writes = calls.filter(
      (c) =>
        c.url.includes("/api/user/preferences") &&
        ["PATCH", "PUT", "POST"].includes(c.method)
    );
    expect(writes).toEqual([]);

    // The GET did fire (and is the only preferences call so far).
    const prefsCalls = calls.filter((c) =>
      c.url.includes("/api/user/preferences")
    );
    expect(prefsCalls.every((c) => c.method === "GET")).toBe(true);
    expect(prefsCalls.length).toBeGreaterThanOrEqual(1);
  });

  it("(4) hides the skeleton and hydrates server values once the GET resolves", async () => {
    render(<ProfilePage />);

    await flush();
    await flush();
    expect(byTestId("profile-skeleton")).not.toBeNull();

    // The backend responds.
    releasePrefsGet();

    // Values hydrate: the server display name lands in the (now enabled) field.
    await waitFor(() => {
      const input = container.querySelector<HTMLInputElement>(
        "#identity-display-name"
      );
      expect(input?.value).toBe("Ada");
      expect(input?.disabled).toBe(false);
    });

    // Skeleton is gone and the write affordances are present.
    expect(byTestId("profile-skeleton")).toBeNull();
    expect(buttonByText("Save preferences")).not.toBeNull();
  });
});

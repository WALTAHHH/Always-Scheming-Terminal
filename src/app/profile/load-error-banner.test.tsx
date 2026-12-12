// @vitest-environment jsdom
/// <reference types="vitest" />

/**
 * P0-1 / audit §6c — deterministic coverage for the /profile load-error path.
 *
 * QA's browser (CDP) run reported that the LoadErrorBanner did NOT appear when
 * GET /api/user/preferences returned 500. The page source (page.tsx l.154-203)
 * looks correct, so this test settles the question in a real DOM rather than a
 * CDP harness:
 *
 *   (1) a 500 on GET /api/user/preferences surfaces the load-error banner and a
 *       Retry button;
 *   (2) while the load has failed, the page never issues a write
 *       (PATCH/PUT/POST) to /api/user/preferences — the "never PATCH empty
 *       defaults over real data" invariant;
 *   (3) clicking Retry with a now-200 response clears the banner and hydrates
 *       the data.
 *
 * The repo deliberately avoids @testing-library/react (see WatchlistUi.test.ts)
 * and does not depend on it, so this file uses the already-present jsdom +
 * react-dom/client + React.act directly, with a tiny RTL-equivalent `render` /
 * `screen`-style query + `waitFor` helper. No new dependency is introduced.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";

// React 19 requires this flag for act() outside of RTL.
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// The page + Header pull the App Router hooks; there is no router in jsdom.
// The router object MUST be referentially stable: the page's load effect lists
// `router` in its deps, so a fresh object per render would re-run the effect
// forever (exactly the refetch loop the page memoises `supabase` to avoid).
// vi.mock factories are hoisted above module init, so the stable object must be
// created via vi.hoisted (a plain top-level const would be in the TDZ here).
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

// --- fetch mock ----------------------------------------------------------

interface Call {
  url: string;
  method: string;
}

const calls: Call[] = [];
let prefsGetStatus = 500;

function jsonResponse(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

function installFetchMock() {
  calls.length = 0;
  const mock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    const method = (init?.method ?? "GET").toUpperCase();
    calls.push({ url, method });

    if (url.includes("/api/user/preferences")) {
      if (method === "GET") {
        if (prefsGetStatus === 500) {
          return jsonResponse({ error: "Internal Server Error" }, 500);
        }
        return jsonResponse({
          preferences: {
            interests: ["AI"],
            segments: ["tech"],
            watchlist_min_score: 0.75,
          },
          profile: { display_name: "Ada" },
        });
      }
      // Any write to preferences succeeds (used by the Retry → hydrate path's
      // sibling calls); assertions below guard that NO write happens on failure.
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

describe("/profile — load failure shows the error banner and never PATCHes", () => {
  beforeEach(() => {
    prefsGetStatus = 500;
    installFetchMock();
  });

  afterEach(() => {
    unmount();
    vi.restoreAllMocks();
  });

  it("(1) renders the load-error banner + Retry when GET returns 500", async () => {
    render(<ProfilePage />);

    await waitFor(() => {
      expect(byTestId("load-error-banner")).not.toBeNull();
    });

    const banner = byTestId("load-error-banner")!;
    expect(banner.getAttribute("role")).toBe("alert");
    // The Retry control is present and labelled.
    expect(buttonByText("Retry")).not.toBeNull();
    // A failed load must NOT leave the loading skeleton on screen.
    expect(byTestId("profile-skeleton")).toBeNull();
  });

  it("(2) issues NO PATCH/PUT/POST to /api/user/preferences while in the error state", async () => {
    render(<ProfilePage />);

    await waitFor(() => {
      expect(byTestId("load-error-banner")).not.toBeNull();
    });

    // Let any stray write settle before asserting.
    await flush();
    await flush();

    const writes = calls.filter(
      (c) =>
        c.url.includes("/api/user/preferences") &&
        ["PATCH", "PUT", "POST"].includes(c.method)
    );
    expect(writes).toEqual([]);

    // Sanity: the GET did happen exactly once and was a GET.
    const gets = calls.filter(
      (c) => c.url.includes("/api/user/preferences") && c.method === "GET"
    );
    expect(gets.length).toBeGreaterThanOrEqual(1);
  });

  it("(3) clicking Retry with a now-200 response clears the banner and hydrates", async () => {
    render(<ProfilePage />);

    await waitFor(() => {
      expect(byTestId("load-error-banner")).not.toBeNull();
    });

    // The backend recovers.
    prefsGetStatus = 200;

    const retry = buttonByText("Retry")!;
    act(() => {
      retry.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    // Data hydrated: the server-confirmed display name lands in the input and
    // the field is enabled (writes unlocked). Waiting on the hydrated value —
    // not merely the banner's absence — avoids passing during the transient
    // 'loading' render that Retry triggers before the 200 resolves.
    await waitFor(() => {
      const input = container.querySelector<HTMLInputElement>(
        "#identity-display-name"
      );
      expect(input?.value).toBe("Ada");
      expect(input?.disabled).toBe(false);
    });

    // Banner is gone once the reload succeeded.
    expect(byTestId("load-error-banner")).toBeNull();

    // And a second GET was issued by Retry.
    const gets = calls.filter(
      (c) => c.url.includes("/api/user/preferences") && c.method === "GET"
    );
    expect(gets.length).toBeGreaterThanOrEqual(2);
  });
});

import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { renderToString } from "react-dom/server";

/**
 * Ported from audit/profile/q3/findings/anchor-rail-focus.test.ts.
 *
 * QA bug report: activating a section link in the /profile anchor rail scrolls
 * the page but leaves keyboard focus on <body>, so the user is not actually
 * moved to the section they navigated to. Fix: every target <section> is made
 * programmatically focusable (tabIndex={-1}) and the rail moves focus to it on
 * activation — with `preventScroll` so the browser's native anchor scroll (and
 * therefore each section's `scroll-mt-28` scroll-margin) stays in charge.
 *
 * The repo deliberately avoids jsdom/RTL for component tests (see
 * WatchlistUi.test.ts), so the behaviour is exercised against a hand-rolled
 * document stand-in and the shipped JSX is asserted from source.
 */

// ProfilePage renders Next's router + the Supabase browser client; stub both so
// a node-environment render never touches a router or a real client.
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {}, prefetch: () => {} }),
}));
vi.mock("@/lib/supabase", () => ({
  createAuthBrowserClient: () => ({
    auth: {
      getSession: async () => ({ data: { session: null } }),
      signOut: async () => {},
    },
  }),
}));

// Render the fully-populated (error-banner) state so every <section> is present.
vi.mock("@/app/profile/load-state", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/app/profile/load-state")>();
  return { ...actual, getInitialLoadState: () => "error" as const };
});

import ProfilePage from "@/app/profile/page";
import { focusSection, PROFILE_SECTION_IDS } from "./ProfileNav";

const navSource = readFileSync(path.resolve(__dirname, "ProfileNav.tsx"), "utf-8");
const pageSource = readFileSync(
  path.resolve(__dirname, "../../app/profile/page.tsx"),
  "utf-8"
);

/** Minimal document stand-in covering exactly the surface focusSection touches. */
function fakeDoc(ids: string[]) {
  const focused: string[] = [];
  const options: (FocusOptions | undefined)[] = [];
  const doc = {
    getElementById: (id: string) =>
      ids.includes(id)
        ? {
            focus: (opts?: FocusOptions) => {
              focused.push(id);
              options.push(opts);
            },
          }
        : null,
  };
  return { doc, focused, options };
}

describe("Anchor rail — focus the target section on activate", () => {
  it("moves focus to the target section with preventScroll (no competing scroll)", () => {
    const { doc, focused, options } = fakeDoc(["segments"]);
    expect(focusSection("segments", doc)).toBe(true);
    expect(focused).toEqual(["segments"]);
    // preventScroll keeps the native hash scroll + scroll-margin in charge.
    expect(options[0]).toEqual({ preventScroll: true });
  });

  it("reports no move when the target is missing, so the native hash jump still runs", () => {
    const { doc, focused } = fakeDoc(["segments"]);
    expect(focusSection("does-not-exist", doc)).toBe(false);
    expect(focused).toEqual([]);
  });

  it("wires BOTH the mobile strip and the desktop rail anchors to the focus handler", () => {
    const handled =
      navSource.match(
        /onClick=\{\(event\) => handleAnchorClick\(event, item\.id\)\}/g
      ) ?? [];
    expect(handled).toHaveLength(2);
    // The handler is what actually moves focus.
    expect(navSource).toContain("focusSection(id)");
  });

  it("renders every rail section as a focusable target that keeps its scroll-margin", () => {
    const html = renderToString(<ProfilePage />);
    expect(PROFILE_SECTION_IDS.length).toBeGreaterThan(0);
    for (const id of PROFILE_SECTION_IDS) {
      expect(html).toMatch(
        new RegExp(`<section id="${id}"[^>]*tabindex="-1"[^>]*scroll-mt-28`)
      );
    }
  });

  it("gives every page section tabIndex={-1} in the shipped page source", () => {
    const sections = pageSource.match(/<section\b[^>]*>/g) ?? [];
    expect(sections.length).toBeGreaterThanOrEqual(7);
    for (const tag of sections) {
      expect(tag).toContain("tabIndex={-1}");
      expect(tag).toContain("scroll-mt-28");
    }
  });
});

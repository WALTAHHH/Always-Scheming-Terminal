import { describe, it, expect, vi } from "vitest";
import { renderToString } from "react-dom/server";

// The page renders Next's router + the Supabase browser client. Stub both so a
// node-environment render never touches a router or a real client.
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

// Render in the fully-populated (error-banner) state — the default profile view
// QA exercises — so the Header + every card section are actually in the markup
// rather than the loading skeleton branch.
vi.mock("@/app/profile/load-state", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/app/profile/load-state")>();
  return { ...actual, getInitialLoadState: () => "error" as const };
});

import ProfilePage from "@/app/profile/page";

/**
 * Skip link (WCAG 2.4.1 "Bypass Blocks", axe `skip-link`).
 *
 * Ported from audit/profile/q3/findings/skip-link.test.ts — the QA spec asserted
 * only that a skip-to-main-content link is present (it shipped as a hard-coded
 * `expect(false).toBe(true)` placeholder). This is the real assertion: the link
 * exists, targets the page's <main id="main">, is the first focusable element,
 * and is visually hidden until focused.
 */
describe("Skip link — a 'Skip to main content' link bypasses the header (WCAG 2.4.1)", () => {
  const html = renderToString(<ProfilePage />);

  it("page contains a skip-to-main-content link", () => {
    const link = /<a[^>]*href="#main"[^>]*>([\s\S]*?)<\/a>/.exec(html);
    expect(link).not.toBeNull();
    expect(link![1].replace(/<[^>]*>/g, "").trim()).toBe("Skip to main content");
  });

  it("targets the single <main id=\"main\"> landmark", () => {
    // The fragment must resolve: exactly one element carries id="main".
    const mains = html.match(/id="main"/g) ?? [];
    expect(mains).toHaveLength(1);
    expect(html).toContain('<main id="main"');
  });

  it("is the first focusable element — it precedes the <header>", () => {
    const skip = html.indexOf('href="#main"');
    const header = html.indexOf("<header");
    expect(skip).toBeGreaterThanOrEqual(0);
    expect(header).toBeGreaterThan(skip);
    // No focusable anchor precedes it in document order: the first anchor in
    // the markup IS the skip link.
    const firstAnchor = html.indexOf("<a ");
    expect(firstAnchor).toBeGreaterThanOrEqual(0);
    expect(firstAnchor).toBeLessThan(header);
    const firstTag = html.slice(firstAnchor, html.indexOf(">", firstAnchor) + 1);
    expect(firstTag).toContain('href="#main"');
  });

  it("is visually hidden until focused (sr-only → not-sr-only on :focus)", () => {
    const link = /<a[^>]*href="#main"[^>]*>/.exec(html)![0];
    const classes = /class="([^"]*)"/.exec(link)![1].split(/\s+/);
    expect(classes).toContain("sr-only");
    expect(classes).toContain("focus:not-sr-only");
  });
});

describe("Skip link — present in the loading state too", () => {
  it("renders the skip link before the header while preferences load", async () => {
    vi.resetModules();
    vi.doMock("@/app/profile/load-state", async (importOriginal) => {
      const actual = await importOriginal<typeof import("@/app/profile/load-state")>();
      return { ...actual, getInitialLoadState: () => "loading" as const };
    });
    const { default: LoadingPage } = await import("@/app/profile/page");
    const loadingHtml = renderToString(<LoadingPage />);

    expect(loadingHtml).toContain('href="#main"');
    const skip = loadingHtml.indexOf('href="#main"');
    const header = loadingHtml.indexOf("<header");
    expect(header).toBeGreaterThan(skip);
    expect(loadingHtml).toContain('<main id="main"');
  });
});

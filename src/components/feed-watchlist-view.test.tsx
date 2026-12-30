// @vitest-environment jsdom

// The feed's Watchlist view narrows the feed to companies the user follows,
// remembers the choice on the device, and says how much is new since last time.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const nav = vi.hoisted(() => ({ query: "", replace: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: nav.replace, refresh: () => {}, prefetch: () => {} }),
  useSearchParams: () => new URLSearchParams(nav.query),
  usePathname: () => "/",
}));

import { Feed, activeFilterChips } from "./Feed";
import { EMPTY_FILTERS } from "./FilterBar";
import { countNewSince, itemMatchesWatchlist, watchedNameSet } from "@/lib/feed-watchlist";
import { notifyWatchlistChanged } from "@/lib/watchlist";
import type { FeedItem } from "@/lib/database.types";

function item(id: string, title: string, company: string[], hoursAgo = 1): FeedItem {
  const at = new Date(Date.now() - hoursAgo * 3600_000).toISOString();
  return {
    id, source_id: null, external_id: null, title, body: null,
    url: `https://example.com/${id}`, author: null, published_at: at, ingested_at: at,
    tags: { category: [], platform: [], theme: [], company },
    content_type: "article", embedding: null, signals_extracted_at: null,
    sources: { name: `Source ${id}`, url: "https://example.com", source_type: "news" },
  } as FeedItem;
}

const watchEntry = (name: string, ticker: string | null) => ({
  id: name, entity_id: name, created_at: null,
  entity: { id: name, canonical_name: name, ticker, exchange: null, entity_type: "company" },
});

let watchlist = [watchEntry("Roblox", "RBLX")];

let watchlistStatus = 200;

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  nav.query = "";
  nav.replace.mockClear();
  window.history.replaceState(null, "", "/");
  watchlistStatus = 200;
  watchlist = [watchEntry("Roblox", "RBLX")];
  (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver ??= class {
    observe() {} disconnect() {} unobserve() {}
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (String(url).startsWith("/api/v1/watchlist")) {
        if (watchlistStatus !== 200) return new Response("{}", { status: watchlistStatus });
        return new Response(JSON.stringify({ data: watchlist, entity_ids: [], count: watchlist.length }));
      }
      if (String(url).startsWith("/api/v1/entity-aliases")) {
        return new Response(JSON.stringify({ aliases: { rblx: "Roblox" }, segments: {} }));
      }
      return new Response("{}", { status: 404 });
    })
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("feed-watchlist helpers", () => {
  it("matches by canonical name, ticker or alias", () => {
    const watched = watchedNameSet([watchEntry("Roblox", "RBLX")]);
    expect(itemMatchesWatchlist(item("1", "a", ["Roblox"]), watched)).toBe(true);
    expect(itemMatchesWatchlist(item("2", "b", ["RBLX"]), watched)).toBe(true);
    const aliases = new Map([["roblox corp", "Roblox"]]);
    expect(itemMatchesWatchlist(item("3", "c", ["Roblox Corp"]), watched, aliases)).toBe(true);
    expect(itemMatchesWatchlist(item("4", "d", ["Nintendo"]), watched, aliases)).toBe(false);
    expect(itemMatchesWatchlist(item("5", "e", ["Roblox"]), new Set())).toBe(false);
  });

  it("counts items newer than the last look", () => {
    const since = new Date(Date.now() - 5 * 3600_000).toISOString();
    const items = [item("1", "a", [], 1), item("2", "b", [], 2), item("3", "c", [], 10)];
    expect(countNewSince(items, since)).toBe(2);
    expect(countNewSince(items, null)).toBe(0);
    // Published before the last look but ingested after it: still new.
    const late = { ...item("4", "d", [], 10), ingested_at: new Date().toISOString() } as FeedItem;
    expect(countNewSince([late], since)).toBe(1);
  });
});

describe("Feed watchlist view", () => {
  const items = [
    item("1", "Roblox bookings jump", ["Roblox"], 1),
    item("2", "Nintendo ships units", ["Nintendo"], 2),
    item("3", "RBLX creator payouts", ["RBLX"], 30),
  ];

  it("narrows to watched companies, shows it is on, and remembers the view", async () => {
    render(<Feed items={items} sources={[]} filters={EMPTY_FILTERS} />);
    await waitFor(() => expect(screen.getAllByText(/Nintendo ships units/).length).toBeGreaterThan(0));

    fireEvent.click(screen.getByTestId("feed-watchlist-button"));
    await waitFor(() => expect(screen.queryAllByText(/Nintendo ships units/)).toHaveLength(0));
    expect(screen.getAllByText(/Roblox bookings jump/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/RBLX creator payouts/).length).toBeGreaterThan(0);
    expect(screen.getByTestId("feed-watchlist-button").getAttribute("aria-pressed")).toBe("true");
    expect(localStorage.getItem("ast.feed-watchlist-view")).toBe("1");

    fireEvent.click(screen.getByTestId("feed-watchlist-button"));
    await waitFor(() => expect(screen.getAllByText(/Nintendo ships units/).length).toBeGreaterThan(0));
    expect(localStorage.getItem("ast.feed-watchlist-view")).toBeNull();
  });

  it("says how many stories are new since the last look", async () => {
    localStorage.setItem("ast.feed-watchlist-view", "1");
    localStorage.setItem("ast.watchlist-last-seen", new Date(Date.now() - 5 * 3600_000).toISOString());
    render(<Feed items={items} sources={[]} filters={EMPTY_FILTERS} />);
    const status = await screen.findByTestId("watchlist-status");
    expect(status.textContent).toMatch(/1 new since you last looked/);
  });

  it("keeps the same 'new since' count when the feed mounts again (phone layout remount)", async () => {
    localStorage.setItem("ast.feed-watchlist-view", "1");
    localStorage.setItem("ast.watchlist-last-seen", new Date(Date.now() - 5 * 3600_000).toISOString());
    const first = render(<Feed items={items} sources={[]} filters={EMPTY_FILTERS} />);
    expect((await screen.findByTestId("watchlist-status")).textContent).toMatch(/1 new/);
    first.unmount();
    render(<Feed items={items} sources={[]} filters={EMPTY_FILTERS} />);
    expect((await screen.findByTestId("watchlist-status")).textContent).toMatch(/1 new/);
  });

  it("turns on from ?watch=1 and drops the parameter from the URL", async () => {
    nav.query = "watch=1&company=Roblox";
    render(<Feed items={items} sources={[]} filters={EMPTY_FILTERS} />);
    await waitFor(() =>
      expect(screen.getByTestId("feed-watchlist-button").getAttribute("aria-pressed")).toBe("true")
    );
    expect(window.location.pathname + window.location.search).toBe("/?company=Roblox");
    expect(nav.replace).not.toHaveBeenCalled(); // it would load the whole page again
  });

  it("turns on when ?watch=1 arrives while the feed is already open (account menu link)", async () => {
    const { rerender } = render(<Feed items={items} sources={[]} filters={EMPTY_FILTERS} />);
    const button = screen.getByTestId("feed-watchlist-button");
    expect(button.getAttribute("aria-pressed")).toBe("false");
    nav.query = "watch=1";
    window.history.replaceState(null, "", "/?watch=1");
    rerender(<Feed items={items} sources={[]} filters={EMPTY_FILTERS} />);
    await waitFor(() => expect(button.getAttribute("aria-pressed")).toBe("true"));
    expect(window.location.pathname + window.location.search).toBe("/");
    expect(nav.replace).not.toHaveBeenCalled(); // it would load the whole page again
  });

  it("shows the whole feed with a sign-in note when signed out", async () => {
    watchlistStatus = 401;
    localStorage.setItem("ast.feed-watchlist-view", "1");
    render(<Feed items={items} sources={[]} filters={EMPTY_FILTERS} />);
    expect((await screen.findByTestId("watchlist-status")).textContent).toMatch(/Sign in/);
    expect(screen.getAllByText(/Nintendo ships units/).length).toBeGreaterThan(0);
  });

  it("explains an empty watchlist, and refreshes when the drawer follows a company", async () => {
    watchlist = [];
    localStorage.setItem("ast.feed-watchlist-view", "1");
    render(<Feed items={items} sources={[]} filters={EMPTY_FILTERS} />);
    expect((await screen.findByTestId("watchlist-status")).textContent).toMatch(/watchlist is empty/);

    watchlist = [watchEntry("Nintendo", "7974.T")];
    act(() => notifyWatchlistChanged());
    await waitFor(() => expect(screen.getAllByText(/Nintendo ships units/).length).toBeGreaterThan(0));
    expect(screen.queryAllByText(/Roblox bookings jump/)).toHaveLength(0);
  });
});

describe("filter chips from the previous review", () => {
  it("gives one chip per value even when a value repeats", () => {
    const chips = activeFilterChips({ ...EMPTY_FILTERS, themes: ["ai", "ai"] });
    expect(chips.map((c) => c.label)).toEqual(["ai"]);
  });

  it("shows default values as plain chips when no Clear handler is given", () => {
    render(
      <Feed items={[]} sources={[]} filters={{ ...EMPTY_FILTERS, themes: ["ai"] }} interestsDefaultApplied />
    );
    expect(screen.queryByTestId("interests-default-chip")).toBeNull();
    expect(screen.getByRole("button", { name: "Remove filter ai" })).toBeTruthy();
  });
});

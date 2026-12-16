// @vitest-environment jsdom

// Profile interests used to narrow the feed silently: LiveFeed seeded them as a
// theme filter with no chip, the filter drawer kept its own empty state, and
// phones had no way to open the drawer at all. These tests pin the fix.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {}, prefetch: () => {} }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/",
}));

import { Feed, activeFilterChips, removeFilterValue } from "./Feed";
import { FilterBar, EMPTY_FILTERS } from "./FilterBar";
import { LiveFeed } from "./LiveFeed";
import type { FeedItem } from "@/lib/database.types";

function item(id: string, title: string, theme: string[]): FeedItem {
  return {
    id,
    source_id: null,
    external_id: null,
    title,
    body: null,
    url: `https://example.com/${id}`,
    author: null,
    published_at: new Date().toISOString(),
    ingested_at: new Date().toISOString(),
    tags: { category: [], platform: [], theme, company: [] },
    content_type: "article",
    embedding: null,
    signals_extracted_at: null,
    sources: { name: "Naavik", url: "https://naavik.co", source_type: "newsletter" },
  } as FeedItem;
}

beforeEach(() => {
  sessionStorage.clear();
  // jsdom lacks these; LiveFeed and Feed touch them on mount.
  window.matchMedia ??= ((q: string) => ({
    matches: false, media: q, onchange: null,
    addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
  (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver ??= class {
    observe() {} disconnect() {} unobserve() {}
  };
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("active filter chips", () => {
  it("lists one chip per value and removes a single value", () => {
    const f = { ...EMPTY_FILTERS, themes: ["ai", "ugc"], companies: ["Roblox"], search: "gta" };
    expect(activeFilterChips(f).map((c) => c.label)).toEqual(["ai", "ugc", "Roblox", '"gta"']);
    expect(activeFilterChips(f, { hideThemes: true }).map((c) => c.label)).toEqual(["Roblox", '"gta"']);
    expect(removeFilterValue(f, "themes", "ai").themes).toEqual(["ugc"]);
    expect(removeFilterValue(f, "search", "gta").search).toBe("");
  });
});

describe("Feed filter controls", () => {
  it("shows a Filter button even with no filters, and it opens the drawer", async () => {
    render(<Feed items={[]} sources={[]} filters={EMPTY_FILTERS} />);
    const button = screen.getByTestId("feed-filter-button");
    fireEvent.click(button);
    const search = await screen.findByLabelText("Search the feed");
    expect(search.closest(".translate-x-0")).not.toBeNull();
  });

  it("offers Clear filters in the empty state and clears every filter", () => {
    const onChange = vi.fn();
    render(
      <Feed
        items={[item("1", "Roblox Q3", ["ugc"])]}
        sources={[]}
        filters={{ ...EMPTY_FILTERS, themes: ["ai"] }}
        onFiltersChange={onChange}
      />
    );
    expect(screen.getByText("No items match your filters.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(onChange).toHaveBeenLastCalledWith(EMPTY_FILTERS);
  });
});

describe("FilterBar in controlled mode", () => {
  it("reflects filters it did not set itself", async () => {
    render(
      <FilterBar
        sources={[]}
        tagCounts={{}}
        filters={{ ...EMPTY_FILTERS, themes: ["live-services"] }}
        onFilterChange={() => {}}
      />
    );
    // Clear All only renders when the drawer sees an active filter.
    expect(await screen.findByText(/Clear All/)).toBeTruthy();
  });
});

describe("LiveFeed interests default", () => {
  it("shows the interests chip when profile interests narrow the feed, and Clear removes it", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (String(url).startsWith("/api/user/preferences")) {
          return new Response(JSON.stringify({ preferences: { interests: ["live-services"], segments: [] } }));
        }
        return new Response("{}", { status: 404 });
      })
    );
    render(
      <LiveFeed
        initialItems={[item("1", "Live service story", ["live-services"]), item("2", "Other story", ["ugc"])]}
        initialHasMore={false}
        sources={[]}
      />
    );
    const chip = await screen.findAllByTestId("interests-default-chip");
    expect(chip[0].textContent).toContain("Filtered to your interests");
    await waitFor(() => expect(document.body.textContent).toContain("1 articles →"));

    fireEvent.click(chip[0]);
    await waitFor(() => expect(screen.queryAllByTestId("interests-default-chip")).toHaveLength(0));
    expect(document.body.textContent).toContain("2 articles →");
    expect(sessionStorage.getItem("ast.interests-default-dismissed")).toBe("1");
  });
});

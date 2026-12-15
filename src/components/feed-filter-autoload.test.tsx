// @vitest-environment jsdom

// A filter that matches few loaded stories must not make infinite scroll page
// through the whole archive (Matt, 2026-12-15: Earnings showed zero, then the
// loading animation looped). Auto-loading stops after a few dry pages and the
// reader gets a "Search older stories" button instead.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {}, prefetch: () => {} }),
  useSearchParams: () => new URLSearchParams(""),
  usePathname: () => "/",
}));

import { Feed, MAX_DRY_AUTO_LOADS } from "./Feed";
import { EMPTY_FILTERS, type FilterState } from "./FilterBar";
import type { FeedItem } from "@/lib/database.types";

function item(n: number, category: string[] = []): FeedItem {
  const at = new Date(Date.UTC(2026, 11, 14) - n * 3600_000).toISOString();
  return {
    id: `i${n}`, source_id: null, external_id: null, title: `Story ${n}`, body: null,
    url: `https://example.com/${n}`, author: null, published_at: at, ingested_at: at,
    tags: { category, platform: [], theme: [], company: [] },
    content_type: "article", embedding: null, signals_extracted_at: null,
    sources: { name: "Source", url: "https://example.com", source_type: "news" },
  } as FeedItem;
}

// Fires as soon as the sentinel is observed, like a sentinel already on screen.
let observed = 0;
class EagerObserver {
  constructor(private cb: (e: { isIntersecting: boolean }[]) => void) {}
  observe() { observed++; queueMicrotask(() => this.cb([{ isIntersecting: true }])); }
  disconnect() {}
  unobserve() {}
}

let loads = 0;
function Harness({ filters }: { filters: FilterState }) {
  const [items, setItems] = useState(() => Array.from({ length: 10 }, (_, i) => item(i)));
  const [loading, setLoading] = useState(false);
  const onLoadMore = () => {
    if (loading) return;
    loads++;
    setLoading(true);
    setTimeout(() => {
      setItems((prev) => [...prev, ...Array.from({ length: 10 }, (_, i) => item(prev.length + i))]);
      setLoading(false);
    }, 0);
  };
  return (
    <Feed items={items} sources={[]} hasMore={items.length < 60} loadingMore={loading} onLoadMore={onLoadMore} filters={filters} onFiltersChange={() => {}} />
  );
}

beforeEach(() => {
  loads = 0;
  observed = 0;
  vi.stubGlobal("IntersectionObserver", EagerObserver);
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 404 })));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function settle() {
  for (let i = 0; i < 30; i++) {
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  }
}

describe("infinite scroll with a filter that matches nothing", () => {
  it("stops auto-loading after a few dry pages and offers to search older stories", async () => {
    render(<Harness filters={{ ...EMPTY_FILTERS, categories: ["earnings"] }} />);
    await settle();
    expect(loads).toBeLessThanOrEqual(MAX_DRY_AUTO_LOADS + 1);
    expect(loads).toBeGreaterThan(0);
    const button = screen.getByTestId("feed-search-older");
    expect(button.textContent).toMatch(/Search older stories \(before /);
    expect(screen.getByTestId("feed-empty-state").textContent).toMatch(/Searched stories back to/);

    const before = loads;
    fireEvent.click(button);
    await settle();
    expect(loads).toBe(before + 1);
  });

  it("keeps auto-loading normally without filters", async () => {
    render(<Harness filters={EMPTY_FILTERS} />);
    await settle();
    expect(loads).toBeGreaterThan(MAX_DRY_AUTO_LOADS + 1);
    expect(screen.queryByTestId("feed-search-older")).toBeNull();
  });
});

describe("new stories from the banner", () => {
  it("do not count as dry pages, so unfiltered scrolling never pauses", async () => {
    function Prepend() {
      const [items, setItems] = useState(() => Array.from({ length: 10 }, (_, i) => item(i + 100)));
      return (
        <>
          <button data-testid="prepend" onClick={() => setItems((p) => [item(-p.length), ...p])} />
          <Feed items={items} sources={[]} hasMore loadingMore={false} filters={EMPTY_FILTERS} onFiltersChange={() => {}} />
        </>
      );
    }
    vi.stubGlobal("IntersectionObserver", class { observe() {} disconnect() {} unobserve() {} });
    render(<Prepend />);
    for (let i = 0; i < 4; i++) fireEvent.click(screen.getByTestId("prepend"));
    await settle();
    expect(screen.queryByTestId("feed-search-older")).toBeNull();
  });
});

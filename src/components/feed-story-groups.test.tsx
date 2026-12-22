// @vitest-environment jsdom

// The feed groups reports by the story ingest stored on each item
// (content.origin_cluster_id), not by how alike their titles are.

import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {}, prefetch: () => {} }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/",
}));

import { Feed } from "./Feed";
import { EMPTY_FILTERS } from "./FilterBar";
import type { FeedItem } from "@/lib/database.types";

function item(id: string, title: string, source: string, origin: string | null): FeedItem {
  const now = new Date().toISOString();
  return {
    id,
    title,
    url: `https://example.com/${id}`,
    published_at: now,
    ingested_at: now,
    tags: { category: [], platform: [], theme: [], company: [] },
    content_type: "article",
    origin_cluster_id: origin,
    sources: { name: source, url: "https://example.com", source_type: "rss" },
  } as unknown as FeedItem;
}

beforeEach(() => {
  (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver ??= class {
    observe() {} disconnect() {} unobserve() {}
  };
});
afterEach(cleanup);

it("groups a story told in other words, and keeps alike titles on separate stories apart", async () => {
  render(
    <Feed
      sources={[]}
      filters={EMPTY_FILTERS}
      items={[
        item("c", "Electronic Arts to become part of new holding firm", "GamesIndustry.biz", "a"),
        item("g1", "GTA 6 Dirty Work walkthrough", "Eurogamer", null),
        item("g2", "GTA 6 Doggie Bag walkthrough", "80 Level", null),
        item("b", "Savvy confirms its biggest merger yet", "MobileGamer.biz", "a"),
        item("a", "PIF names Andrew Wilson chief executive", "PocketGamer.biz", null),
      ]}
    />
  );
  expect(await screen.findByText(/5 articles → 3 stories/)).toBeTruthy();
  expect(screen.getAllByText(/2 related/)).toHaveLength(1);
  expect(screen.queryByText(/1 related/)).toBeNull();
  expect(screen.getByText("3 sources")).toBeTruthy();
});

import { beforeEach, describe, expect, it, vi } from "vitest";

/** Feeds and stories added by link (decision 064) must not trip over each other. */

const m = vi.hoisted(() => ({
  parseURL: vi.fn(),
  upserted: [] as { url: string }[],
  sources: [] as Record<string, unknown>[],
  handAdded: [] as { external_id: string }[],
}));

vi.mock("rss-parser", () => ({ default: class { parseURL = m.parseURL; } }));
vi.mock("./entity-resolver", () => ({ resolveEntitiesFromText: async () => [], resolveCompanyNamesToEntityIds: async () => new Map() }));
vi.mock("./origin-clusters", () => ({ updateOriginClusters: async () => ({ items: 0, repeats: 0, updated: 0, skipped: 0 }) }));
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    rpc: async () => ({ error: null }),
    from: (table: string) => {
      let rows: unknown[] = table === "sources" ? m.sources : [];
      const q: Record<string, unknown> = {};
      for (const op of ["select", "eq", "is", "in", "gte", "lte", "order", "limit", "range", "insert", "update"]) q[op] = () => q;
      q.like = (_c: string, pattern: string) => {
        if (pattern === "manual:%") rows = m.handAdded;
        return q;
      };
      q.upsert = (sent: { url: string }[]) => {
        if (table === "content") m.upserted.push(...sent);
        return q;
      };
      q.single = async () => ({ data: rows[0], error: null });
      q.then = (ok: (v: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(ok);
      return q;
    },
  }),
}));

import { ingestAll, ingestOne } from "./ingest";

const feed = { id: "s1", name: "Example", url: "https://e.com", feed_url: "https://e.com/feed", source_type: "news", active: true };
const byLink = { id: "s2", name: "By link", url: "https://x.com", feed_url: "manual:x.com", source_type: "news", active: true };

beforeEach(() => {
  m.upserted.length = 0;
  m.sources = [feed];
  m.handAdded = [];
  m.parseURL.mockReset().mockResolvedValue({
    items: [
      { guid: "1", title: "Added by hand before", link: "https://www.e.com/a/?utm_source=rss" },
      { guid: "2", title: "New", link: "https://www.e.com/b" },
    ],
  });
});

describe("ingest and stories added by link", () => {
  it("does not store a story again when its feed brings it later", async () => {
    m.handAdded = [{ external_id: "manual:e.com/a" }];
    expect((await ingestOne("s1")).errors).toEqual([]);
    expect(m.upserted.map((r) => r.url)).toEqual(["https://www.e.com/b"]);
  });

  it("stores both when neither was added by link", async () => {
    await ingestOne("s1");
    expect(m.upserted).toHaveLength(2);
  });

  it("never fetches a source that has no feed", async () => {
    m.sources = [feed, byLink];
    const names = (await ingestAll()).map((r) => r.source);
    expect(names).toContain("Example");
    expect(names).not.toContain("By link");
    expect(m.parseURL).toHaveBeenCalledTimes(1);

    m.sources = [byLink];
    expect((await ingestOne("s2")).errors[0]).toContain("no feed");
    expect(m.parseURL).toHaveBeenCalledTimes(1);
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  parseURL: vi.fn(),
  updates: [] as { table: string; values: Record<string, unknown>; id: unknown }[],
  logs: [] as Record<string, unknown>[],
}));

vi.mock("rss-parser", () => ({
  default: class {
    parseURL = mocks.parseURL;
  },
}));

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    rpc: async () => ({ error: null }),
    from: (table: string) => ({
      select: () => ({
        eq: () => ({
          single: async () => ({
            data: { id: "s1", name: "arXiv cs.GR", url: "https://arxiv.org", feed_url: "https://rss.arxiv.org/rss/cs.GR", source_type: "analysis" },
            error: null,
          }),
        }),
      }),
      insert: async (row: Record<string, unknown>) => {
        mocks.logs.push(row);
        return { error: null };
      },
      update: (values: Record<string, unknown>) => ({
        eq: async (_column: string, id: unknown) => {
          mocks.updates.push({ table, values, id });
          return { error: null };
        },
      }),
    }),
  }),
}));

import { ingestOne } from "./ingest";

const fetchedUpdates = () =>
  mocks.updates.filter((u) => u.table === "sources" && u.id === "s1" && "last_fetched_at" in u.values);

describe("a feed with no items", () => {
  beforeEach(() => {
    mocks.parseURL.mockReset();
    mocks.updates.length = 0;
    mocks.logs.length = 0;
  });

  it("counts as fetched, so the health check does not call the source dead", async () => {
    mocks.parseURL.mockResolvedValue({ items: [] });
    const result = await ingestOne("s1");
    expect(result.errors).toEqual([]);
    expect(mocks.logs[0]).toMatchObject({ success: true, fetched: 0 });
    expect(fetchedUpdates()).toHaveLength(1);
  });

  it("leaves the fetch time alone when the feed cannot be read", async () => {
    vi.useFakeTimers();
    try {
      mocks.parseURL.mockRejectedValue(new Error("Status code 404"));
      const run = ingestOne("s1");
      await vi.runAllTimersAsync();
      expect((await run).errors).toEqual(["Fetch: Status code 404"]);
      expect(fetchedUpdates()).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

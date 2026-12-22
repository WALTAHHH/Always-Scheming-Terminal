import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ echoes: { data: [] as unknown[], error: null as { message: string } | null } }));

vi.mock("@/lib/api-auth", () => ({ requireSignalAccess: async () => ({ ok: true, recentOnly: false }) }));
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    from: (table: string) => {
      const q: Record<string, unknown> = {};
      for (const m of ["select", "gte", "lte", "eq", "order"]) q[m] = () => q;
      q.limit = () =>
        Promise.resolve({
          data: [
            {
              id: "s1",
              signal_type: "layoffs",
              summary: "Playrix cuts staff",
              investment_relevance_score: 0.7,
              created_at: "2026-12-20T00:00:00Z",
              content: { id: "c1", title: "Playrix cutting staff", url: "https://e/1", published_at: "2026-12-20T00:00:00Z", origin_cluster_id: "c0", content_tags: [] },
            },
          ],
          error: null,
        });
      q.in = () => Promise.resolve(table === "content" ? state.echoes : { data: [], error: null });
      return q;
    },
  }),
}));

import { GET } from "./route";

const call = async () => (await GET(new Request("https://x/api/v1/signals"))).json();

describe("GET /api/v1/signals", () => {
  beforeEach(() => {
    state.echoes = { data: [], error: null };
  });

  it("counts reports that never became signals", async () => {
    state.echoes = { data: [{ origin_cluster_id: "c0" }, { origin_cluster_id: "c0" }], error: null };
    expect((await call()).signals).toMatchObject([{ id: "s1", report_count: 3 }]);
  });

  it("still returns signals when the count read fails", async () => {
    state.echoes = { data: null as never, error: { message: "down" } };
    expect((await call()).signals).toMatchObject([{ id: "s1", report_count: 1 }]);
  });
});

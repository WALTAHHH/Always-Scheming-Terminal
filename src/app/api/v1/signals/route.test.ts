import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ signals: null as unknown[] | null, echoes: { data: [] as unknown[], error: null as { message: string } | null } }));

vi.mock("@/lib/api-auth", () => ({ requireSignalAccess: async () => ({ ok: true, recentOnly: false }) }));
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    from: (table: string) => {
      const q: Record<string, unknown> = {};
      if (table === "entities" || table === "entity_aliases") {
        let rows: Array<Record<string, string>> =
          table === "entities"
            ? [{ id: "ea", canonical_name: "Electronic Arts", ticker: "EA" }, { id: "ne", canonical_name: "NetEase", ticker: "NTES" }]
            : [];
        q.select = q.limit = (n: number) => q;
        q.ilike = q.eq = (col: string, v: string) => {
          rows = rows.filter((r) => r[col]?.toLowerCase() === v.toLowerCase());
          return q;
        };
        q.then = (resolve: (v: unknown) => void) => resolve({ data: rows, error: null });
        return q;
      }
      for (const m of ["select", "gte", "lte", "eq", "order"]) q[m] = () => q;
      q.limit = (n: number) =>
        Promise.resolve({
          data: (state.signals ?? [DEFAULT]).slice(0, n),
          error: null,
        });
      q.in = () => Promise.resolve(table === "content" ? state.echoes : { data: [], error: null });
      return q;
    },
  }),
}));

const DEFAULT = {
  id: "s1",
  signal_type: "layoffs",
  summary: "Playrix cuts staff",
  investment_relevance_score: 0.7,
  created_at: "2026-12-20T00:00:00Z",
  content: { id: "c1", title: "Playrix cutting staff", url: "https://e/1", published_at: "2026-12-20T00:00:00Z", origin_cluster_id: "c0", content_tags: [] },
};

import { GET } from "./route";

const call = async () => (await GET(new Request("https://x/api/v1/signals"))).json();

describe("GET /api/v1/signals", () => {
  beforeEach(() => {
    state.echoes = { data: [], error: null };
    state.signals = null;
  });

  it("refuses a name, date or score it cannot use, instead of ignoring it", async () => {
    for (const [qs, error] of [
      ["compny=Nintendo", /Unknown parameter "compny"/],
      ["type=layoffs", /Use signal_type/],
      ["since=lastweek", /since must be an ISO date/],
      ["until=2026-02-30", /until must be an ISO date/],
      ["min_score=high", /min_score must be a number/],
      ["company=Nope", /No tracked company/],
    ] as const) {
      const res = await GET(new Request(`https://x/api/v1/signals?${qs}`));
      expect(res.status, qs).toBe(400);
      expect((await res.json()).error).toMatch(error);
    }
  });

  it("matches the company itself, so EA does not find NetEase, however far back the match is", async () => {
    const signal = (id: string, company: string, entity_id: string) => ({
      id,
      signal_type: "layoffs",
      summary: id,
      investment_relevance_score: 0.7,
      created_at: "2026-12-20T00:00:00Z",
      content: { id: `c-${id}`, title: `${company} news ${id}`, url: "", published_at: "2026-12-20T00:00:00Z", origin_cluster_id: null, content_tags: [{ dimension: "company", value: company, entity_id }] },
    });
    state.signals = [signal("n", "NetEase", "ne"), signal("e", "EA", "ea")];
    const ids = async (qs: string) =>
      (await (await GET(new Request(`https://x/api/v1/signals?${qs}`))).json()).signals.map((s: { id: string }) => s.id);
    expect(await ids("company=EA&limit=1")).toEqual(["e"]);
    expect(await ids("company=ntes&limit=1")).toEqual(["n"]);
    expect(await ids("since=2026-12-01&limit=1")).toHaveLength(1);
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

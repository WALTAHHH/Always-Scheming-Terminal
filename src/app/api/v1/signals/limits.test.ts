import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ recentOnly: true, rows: [] as Array<Record<string, unknown>> }));

vi.mock("@/lib/api-auth", async (original) => ({
  ...(await original<typeof import("@/lib/api-auth")>()),
  requireSignalAccess: async () => ({ ok: true, recentOnly: m.recentOnly }),
}));
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    from: () => {
      const b: Record<string, unknown> = {};
      for (const name of ["select", "eq", "gte", "lte", "in", "order", "limit"]) b[name] = () => b;
      b.single = async () => ({ data: m.rows[0], error: null });
      b.then = (resolve: (v: unknown) => void) => resolve({ data: m.rows, error: null });
      return b;
    },
  }),
}));

import { GET } from "./route";
import { GET as GET_ONE } from "./[id]/route";

const row = (id: string, daysAgo: number | null) => {
  const at = daysAgo === null ? null : new Date(Date.now() - daysAgo * 86_400_000).toISOString();
  return {
    id,
    signal_type: "earnings",
    summary: id,
    investment_relevance_score: 0.5,
    created_at: new Date().toISOString(),
    content: { id: `c-${id}`, title: `${id} headline`, url: "", published_at: at, content_tags: [] },
  };
};
const ids = async (qs = "") =>
  (await (await GET(new Request(`http://x/api/v1/signals${qs}`))).json()).signals.map((s: { id: string }) => s.id);
const one = () => GET_ONE(new Request("http://x/api/v1/signals/a"), { params: Promise.resolve({ id: "a" }) });

beforeEach(() => {
  m.recentOnly = true;
  m.rows = [row("fresh", 1), row("stale", 30)];
});

describe("signals without a key of your own", () => {
  it("go back 7 days, even when an older start is asked for", async () => {
    expect(await ids()).toEqual(["fresh"]);
    expect(await ids("?since=2020-01-01")).toEqual(["fresh"]);
    m.recentOnly = false;
    expect(await ids()).toEqual(["fresh", "stale"]);
  });

  it("say how many older ones match, without showing them", async () => {
    const notice = async (qs = "") => (await (await GET(new Request(`http://x/api/v1/signals${qs}`))).json()).notice;
    expect(await notice()).toMatch(/At least 1 older one matches too/);
    // Asked only for recent ones, or only for ones older than the hidden one: nothing to report.
    const day = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
    expect(await notice(`?since=${day(3)}`)).not.toMatch(/older one/);
    expect(await notice(`?until=${day(40)}`)).not.toMatch(/older one/);
    m.recentOnly = false;
    expect(await notice()).toBeUndefined();
  });

  it("refuse an older signal by id, and one with no date", async () => {
    for (const days of [30, null]) {
      m.rows = [row("a", days)];
      m.recentOnly = true;
      const res = await one();
      expect(res.status).toBe(403);
      expect(await res.json()).not.toHaveProperty("summary");
      m.recentOnly = false;
      expect((await one()).status).toBe(200);
    }
    m.recentOnly = true;
    m.rows = [row("a", 1)];
    expect((await one()).status).toBe(200);
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  owner: "o",
  select: "" as string,
  calls: [] as Array<[string, ...unknown[]]>,
  data: [] as unknown[],
  count: 0,
  entities: [] as Array<Record<string, string>>,
}));

vi.mock("@/lib/api-auth", () => ({ requireApiKey: async () => ({ ok: true, keyId: "k", owner: m.owner, limits: { recentOnly: m.owner === "public" } }) }));
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    from: (table: string) => {
      const b: Record<string, unknown> = {};
      if (table !== "content") {
        let rows = table === "entities" ? m.entities : [];
        b.select = b.limit = () => b;
        b.ilike = b.eq = (col: string, v: string) => {
          rows = rows.filter((r) => r[col]?.toLowerCase() === v.toLowerCase());
          return b;
        };
        b.then = (resolve: (v: unknown) => void) => resolve({ data: rows, error: null });
        return b;
      }
      for (const name of ["order", "limit", "lt", "eq", "gte", "lte", "or"]) {
        b[name] = (...args: unknown[]) => {
          m.calls.push([name, ...args]);
          return b;
        };
      }
      b.select = (s: string, opts?: { head?: boolean }) => {
        // The count query (head: true) is not the page select.
        if (!opts?.head) m.select = s;
        return b;
      };
      b.then = (resolve: (v: unknown) => void) => resolve({ data: m.data, count: m.count, error: null });
      return b;
    },
  }),
}));

import { GET } from "./route";

const get = (qs: string) => GET(new Request(`http://x/api/v1/items${qs}`));

describe("GET /api/v1/items", () => {
  beforeEach(() => {
    m.owner = "o";
    m.select = "";
    m.calls = [];
    m.data = [];
    m.entities = [{ id: "rb", canonical_name: "Roblox", ticker: "RBLX" }];
  });

  it("returns origin_cluster_id, and an item that repeats no story is its own origin", async () => {
    m.data = [
      { id: "b", title: "Echo", published_at: "2026-12-19T10:00:00Z", origin_cluster_id: "a" },
      { id: "a", title: "First report", published_at: "2026-12-19T09:00:00Z", origin_cluster_id: null },
    ];
    const res = await get("");
    expect(m.select).toContain("origin_cluster_id");
    const body = await res.json();
    expect(body.data.map((i: { origin_cluster_id: string }) => i.origin_cluster_id)).toEqual(["a", "a"]);
  });

  it("gives the demo key recent stories only, whatever dates or cursor it sends", async () => {
    m.owner = "public";
    const weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
    for (const qs of ["", "?date_from=2020-01-01", "?cursor=2025-01-01T00:00:00Z"]) {
      m.calls = [];
      const res = await get(qs);
      expect((await res.json()).notice).toMatch(/last 7 days/);
      const from = m.calls.filter((c) => c[0] === "gte" && c[1] === "published_at" && c[2] !== "2020-01-01T00:00:00.000Z");
      // The page and the total are both bounded.
      expect(from, qs).toHaveLength(2);
      for (const c of from) expect(Math.abs(Date.parse(c[2] as string) - weekAgo)).toBeLessThan(5000);
    }
    m.owner = "o";
    m.calls = [];
    expect(await (await get("")).json()).not.toHaveProperty("notice");
    expect(m.calls.some((c) => c[0] === "gte")).toBe(false);
  });

  it("uses an inner join on signals when filtering by signal_type, so unmatched items drop out", async () => {
    const res = await get("?signal_type=acquisition");
    expect(res.status).toBe(200);
    expect(m.select).toMatch(/signals!inner\s*\(/);
    expect(m.calls).toContainEqual(["eq", "signals.signal_type", "acquisition"]);
  });

  it("keeps a plain signals embed without the filter", async () => {
    await get("");
    expect(m.select).not.toContain("!inner");
    expect(m.calls).toContainEqual(["limit", 50]);
  });

  it("caps limit at 100", async () => {
    await get("?limit=5000");
    expect(m.calls).toContainEqual(["limit", 100]);
  });

  it("answers 400 for an unknown signal_type or a bad limit", async () => {
    const bad = await get("?signal_type=merger");
    expect(bad.status).toBe(400);
    expect((await bad.json()).error).toContain("Use one of: acquisition");
    expect((await get("?limit=abc")).status).toBe(400);
  });

  it("returns importance_score and filters on min_importance", async () => {
    const res = await get("?min_importance=0.45");
    expect(res.status).toBe(200);
    expect(m.select).toContain("importance_score");
    expect(m.calls).toContainEqual(["gte", "importance_score", 0.45]);
    expect((await get("?min_importance=2")).status).toBe(400);
  });

  it("answers 400 for offset and other unknown parameters", async () => {
    const res = await get("?offset=100");
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("cursor");
    expect((await get("?limt=5")).status).toBe(400);
  });

  it("answers 400 for a date it cannot read", async () => {
    for (const qs of ["?date_from=lastweek", "?date_to=2026-02-30"]) {
      const res = await get(qs);
      expect(res.status, qs).toBe(400);
      expect((await res.json()).error).toContain("ISO date");
    }
    // The demo key gets the same answer, not a silent last 7 days.
    m.owner = "public";
    expect((await get("?date_from=lastweek")).status).toBe(400);
  });

  it("filters by company name or ticker, in the page and the total, and rejects a name it does not track", async () => {
    m.data = [{ id: "a", published_at: "2026-12-19T09:00:00Z", company_tag: [{ entity_id: "rb" }] }];
    for (const name of ["roblox", "RBLX"]) {
      m.calls = [];
      const res = await get(`?company=${name}`);
      expect(m.select).toContain("company_tag:content_tags!inner(entity_id)");
      expect(m.calls.filter((c) => c[0] === "eq" && c[1] === "company_tag.entity_id" && c[2] === "rb")).toHaveLength(2);
      expect((await res.json()).data[0]).not.toHaveProperty("company_tag");
    }
    const res = await get("?company=Robloks");
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/Robloks.*entity-aliases/);
  });

  it("answers 400 for a cursor it did not issue", async () => {
    expect((await get("?cursor=garbage")).status).toBe(400);
  });

  it("filters by theme with an inner-joined tag embed, and rejects unknown themes", async () => {
    const res = await get("?theme=world-models");
    expect(res.status).toBe(200);
    expect(m.select).toMatch(/theme_tag:content_tags!inner\(dimension, value\)/);
    expect(m.calls).toContainEqual(["eq", "theme_tag.dimension", "theme"]);
    expect(m.calls).toContainEqual(["eq", "theme_tag.value", "world-models"]);
    expect((await get("?theme=nope")).status).toBe(400);
  });

  it("has no theme embed without the filter", async () => {
    await get("");
    expect(m.select).not.toContain("theme_tag");
  });

  it("tells the demo key how many older stories match", async () => {
    m.owner = "public";
    m.count = 12;
    expect((await (await get("?date_from=2026-01-01")).json()).notice).toMatch(/12 older ones match too: use a key from a Pro account/);
    expect(m.calls).toContainEqual(["gte", "published_at", "2026-01-01T00:00:00.000Z"]);
    expect(m.calls.filter((c) => c[0] === "lt")).toHaveLength(1);
    // Asked for the last day only: nothing is hidden.
    m.calls = [];
    const body = await (await get(`?date_from=${new Date(Date.now() - 86_400_000).toISOString()}`)).json();
    expect(body.notice).not.toMatch(/older one/);
    expect(m.calls.some((c) => c[0] === "lt")).toBe(false);
  });
});

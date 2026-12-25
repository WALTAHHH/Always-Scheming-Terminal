import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";

type Row = Record<string, unknown>;

const db = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  tables: {} as Record<string, Row[]>,
  failTable: null as string | null,
  queries: 0,
  running: 0,
  mostAtOnce: 0,
}));

vi.mock("@/lib/admin-auth", () => ({ requireAdmin: () => db.requireAdmin() }));

// A small PostgREST stand-in: filters, order, range, exact counts, and the
// 1000-row cap that made the old counts wrong.
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    from: (table: string) => {
      const filters: ((row: Row) => boolean)[] = [];
      const orders: [string, boolean][] = [];
      let opts: { count?: string; head?: boolean } = {};
      let range: [number, number] = [0, Infinity];
      const run = async () => {
        db.queries++;
        db.running++;
        db.mostAtOnce = Math.max(db.mostAtOnce, db.running);
        await new Promise((resolve) => setTimeout(resolve, 5));
        db.running--;
        if (db.failTable === table) return { data: null, count: null, error: new Error(`${table} is down`) };
        const rows = db.tables[table].filter((row) => filters.every((f) => f(row)));
        rows.sort((a, b) => {
          for (const [column, ascending] of orders) {
            const [x, y] = [String(a[column]), String(b[column])];
            if (x !== y) return (x < y ? -1 : 1) * (ascending ? 1 : -1);
          }
          return 0;
        });
        return {
          data: opts.head ? null : rows.slice(range[0], Math.min(range[1] + 1, range[0] + 1000)),
          count: opts.count ? rows.length : null,
          error: null,
        };
      };
      const query = {
        select: (_columns: string, options = {}) => ((opts = options), query),
        eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), query),
        neq: (c: string, v: unknown) => (filters.push((r) => r[c] !== v), query),
        is: (c: string, v: unknown) => (filters.push((r) => r[c] === v), query),
        not: (c: string, _op: string, v: unknown) => (filters.push((r) => r[c] !== v), query),
        gte: (c: string, v: string) => (filters.push((r) => String(r[c]) >= v), query),
        order: (c: string, o?: { ascending?: boolean }) => (orders.push([c, o?.ascending ?? true]), query),
        range: (from: number, to: number) => ((range = [from, to]), query),
        then: (ok: (v: unknown) => unknown, bad: (e: unknown) => unknown) => run().then(ok, bad),
      };
      return query;
    },
  }),
}));

import { GET } from "./route";

const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
const many = (n: number, make: (i: number) => Row) => Array.from({ length: n }, (_, i) => make(i));
const id = (i: number) => String(i).padStart(6, "0");

beforeEach(() => {
  Object.assign(db, { failTable: null, queries: 0, running: 0, mostAtOnce: 0 });
  db.requireAdmin.mockReset().mockResolvedValue({ userId: "admin" });
  db.tables = {
    content: [
      ...many(1200, (i) => ({ id: id(i), tags: { company: ["x"] }, ingested_at: daysAgo(1) })),
      { id: "old", tags: "{}", ingested_at: daysAgo(40) },
    ],
    content_tags: [
      ...many(1500, (i) => ({ content_id: id(i), dimension: "company", value: "Roblox", entity_id: "e1" })),
      ...many(1100, (i) => ({ content_id: id(i), dimension: "company", value: "Aardvark", entity_id: null })),
      // Sorts last, so it is only seen when every page is read.
      ...many(1300, (i) => ({ content_id: `z${id(i)}`, dimension: "company", value: "Roblox Studio", entity_id: null })),
      ...many(7, (i) => ({ content_id: id(i), dimension: "theme", value: "xr", entity_id: null })),
    ],
    signals: [
      { id: "s1", signal_type: "layoffs", created_at: daysAgo(30) },
      { id: "s2", signal_type: "earnings", created_at: daysAgo(2) },
      { id: "s3", signal_type: "layoffs", created_at: daysAgo(2) },
    ],
    entities: [{ id: "e1", canonical_name: "Roblox" }],
  };
});

describe("GET /api/admin/pipeline", () => {
  it("runs no query for someone who is not an admin", async () => {
    db.requireAdmin.mockResolvedValue(NextResponse.json({ error: "Forbidden" }, { status: 403 }));
    expect((await GET()).status).toBe(403);
    expect(db.queries).toBe(0);
  });

  it("runs its independent queries at the same time", async () => {
    await GET();
    // Ten first queries; the extra pages follow once the counts are known.
    expect(db.mostAtOnce).toBeGreaterThanOrEqual(10);
  });

  it("counts every row past the 1000-row cap", async () => {
    const body = await (await GET()).json();
    expect(body.articles).toEqual({ total: 1201, tagged: 1200, taggedPct: 99.9 });
    expect(body.tagsByDimension).toEqual([
      { dimension: "company", count: 3900 },
      { dimension: "theme", count: 7 },
    ]);
    expect(body.entityResolution).toEqual({
      total: 3900,
      resolved: 1500,
      resolvedPct: 38.5,
      topUnresolved: [
        { value: "Roblox Studio", count: 1300, candidates: ["Roblox"] },
        { value: "Aardvark", count: 1100, candidates: [] },
      ],
    });
    expect(body.articleTimeSeries.reduce((sum: number, d: { count: number }) => sum + d.count, 0)).toBe(1200);
  });

  it("summarises signals by type, by day and by latest", async () => {
    const body = await (await GET()).json();
    expect(body.signals.total).toBe(3);
    expect(body.signals.byType).toEqual([
      { signal_type: "layoffs", count: 2 },
      { signal_type: "earnings", count: 1 },
    ]);
    expect(body.signals.lastCreatedAt).toBe(db.tables.signals[1].created_at);
    expect(body.signalTimeSeries).toHaveLength(14);
    expect(body.signalTimeSeries.at(-3).count).toBe(2);
  });

  it("answers 500 with the reason when a query fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    db.failTable = "signals";
    const res = await GET();
    expect(res.status).toBe(500);
    expect((await res.json()).detail).toBe("signals is down");
  });
});

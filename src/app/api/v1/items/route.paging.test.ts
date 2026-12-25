import { beforeEach, describe, expect, it, vi } from "vitest";

// A small in-memory stand-in for the PostgREST query builder: it applies the
// filters, ordering, limit, exact count and the cursor `or` filter the route
// sends, so a test can page through a whole table.
type Row = { id: string; published_at: string | null; importance_score: number };

const db = vi.hoisted(() => ({ rows: [] as Row[] }));

function cmp(a: string, b: string) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function matchesOr(row: Row, filter: string): boolean {
  // Splits the top-level terms of the `or` string the route builds.
  const terms: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of filter) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === "," && depth === 0) {
      terms.push(cur);
      cur = "";
    } else cur += ch;
  }
  terms.push(cur);
  const one = (t: string): boolean => {
    if (t.startsWith("and(")) return splitAnd(t.slice(4, -1)).every(one);
    if (t === "published_at.is.null") return row.published_at === null;
    const m = /^(published_at|id)\.(lt|eq)\."(.*)"$/.exec(t);
    if (!m) throw new Error(`fake cannot read filter term ${t}`);
    const v = m[1] === "id" ? row.id : row.published_at;
    if (v === null) return false;
    return m[2] === "lt" ? cmp(v, m[3]) < 0 : v === m[3];
  };
  return terms.some(one);
}

function splitAnd(s: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of s) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === "," && depth === 0) {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out;
}

vi.mock("@/lib/api-auth", () => ({ requireApiKey: async () => ({ ok: true, keyId: "k", owner: "o", limits: { recentOnly: false } }) }));
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    from: () => {
      const preds: Array<(r: Row) => boolean> = [];
      let lim = Infinity;
      let head = false;
      const b: Record<string, unknown> = {
        select: (_s: string, opts?: { head?: boolean }) => {
          head = Boolean(opts?.head);
          return b;
        },
        order: () => b,
        limit: (n: number) => {
          lim = n;
          return b;
        },
        gte: (col: keyof Row, v: number) => {
          preds.push((r) => (r[col] as number) >= v);
          return b;
        },
        lt: (col: keyof Row, v: string) => {
          preds.push((r) => r[col] !== null && cmp(r[col] as string, v) < 0);
          return b;
        },
        or: (f: string) => {
          preds.push((r) => matchesOr(r, f));
          return b;
        },
        then: (resolve: (v: unknown) => void) => {
          const matched = db.rows
            .filter((r) => preds.every((p) => p(r)))
            .sort((a, z) => {
              if (a.published_at !== z.published_at) {
                if (a.published_at === null) return 1;
                if (z.published_at === null) return -1;
                return cmp(z.published_at, a.published_at);
              }
              return cmp(z.id, a.id);
            });
          resolve(head ? { data: null, count: matched.length, error: null } : { data: matched.slice(0, lim), error: null });
        },
      };
      return b;
    },
  }),
}));

import { GET } from "./route";

async function pageAll(qs: string) {
  const seen: string[] = [];
  const totals: number[] = [];
  let cursor: string | null = null;
  for (let guard = 0; guard < 100; guard++) {
    const url = `http://x/api/v1/items?${qs}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
    const res = await GET(new Request(url));
    expect(res.status).toBe(200);
    const body = await res.json();
    seen.push(...body.data.map((r: Row) => r.id));
    totals.push(body.total);
    cursor = body.next_cursor;
    if (!cursor) break;
  }
  return { seen, totals };
}

describe("GET /api/v1/items paging", () => {
  beforeEach(() => {
    // 230 rows over 7 timestamps, so every page boundary falls inside a tie,
    // plus 5 rows with no published_at.
    db.rows = Array.from({ length: 235 }, (_, i) => ({
      id: `id-${String(i).padStart(4, "0")}`,
      published_at: i < 230 ? `2026-12-${String(10 + (i % 7)).padStart(2, "0")}T08:00:00+00:00` : null,
      importance_score: (i % 10) / 10,
    }));
  });

  it("returns every row once when many rows share a timestamp", async () => {
    const { seen, totals } = await pageAll("limit=20");
    expect(seen).toHaveLength(235);
    expect(new Set(seen).size).toBe(235);
    expect(new Set(totals)).toEqual(new Set([235]));
  });

  it("pages a min_importance listing to its exact total", async () => {
    const { seen, totals } = await pageAll("limit=7&min_importance=0.5");
    const expected = db.rows.filter((r) => r.importance_score >= 0.5).length;
    expect(expected).toBe(115);
    expect(seen).toHaveLength(expected);
    expect(new Set(seen).size).toBe(expected);
    expect(new Set(totals)).toEqual(new Set([expected]));
  });
});

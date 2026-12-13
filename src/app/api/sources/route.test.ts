import { describe, it, expect, vi, beforeEach } from "vitest";

// ── mocks (hoisted so the route's imports resolve to them) ──────────────────

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
  rpc: vi.fn(),
  from: vi.fn(),
}));

vi.mock("@supabase/supabase-js", () => ({
  createClient: (...args: unknown[]) => mocks.createClient(...args),
}));

// These tests cover the query shape, not auth (see ../__test__/route-auth.test.ts), so the
// admin gate is stubbed to pass.
vi.mock("@/lib/admin-auth", () => ({
  requireAdmin: async () => ({ userId: "admin-user" }),
}));

import { GET } from "./route";

// ── fake PostgREST client ───────────────────────────────────────────────────

type Row = Record<string, unknown>;

/**
 * Minimal stand-in for the supabase-js query builder. It records every
 * round-trip the route makes — a `from(table)` chain or an `rpc(name)` — so a
 * test can assert how many DB calls the route issues. It applies the filters
 * the route actually uses (`eq`, `order`, `limit`) and is awaitable after any
 * chain, which is how the route consumes the builders.
 */
function fakeClient(
  tables: Record<string, Row[]>,
  opts: { rpcData?: unknown; rpcError?: unknown } = {}
) {
  // One entry per round-trip. `from("sources")` and `rpc("admin_source_stats")`
  // are the two constant calls on the aggregate path.
  const calls: string[] = [];

  const makeBuilder = (table: string) => {
    let rows = [...(tables[table] ?? [])];
    let head = false;

    const resolve = () => {
      if (head) return { data: null, error: null, count: rows.length };
      return { data: rows, error: null, count: null };
    };

    const builder: Record<string, unknown> = {
      select: (_cols?: string, o?: Record<string, unknown>) => {
        head = !!(o && o.head);
        return builder;
      },
      eq: (col: string, value: unknown) => {
        rows = rows.filter((row) => row[col] === value);
        return builder;
      },
      order: (col: string, o?: { ascending?: boolean; nullsFirst?: boolean }) => {
        const asc = o?.ascending !== false;
        rows = [...rows].sort((a, b) => {
          const av = a[col] as string | null;
          const bv = b[col] as string | null;
          if (av == null && bv == null) return 0;
          if (av == null) return o?.nullsFirst ? -1 : 1;
          if (bv == null) return o?.nullsFirst ? 1 : -1;
          return asc ? (av < bv ? -1 : av > bv ? 1 : 0) : av > bv ? -1 : av < bv ? 1 : 0;
        });
        return builder;
      },
      limit: (n: number) => {
        rows = rows.slice(0, n);
        return builder;
      },
      maybeSingle: () => Promise.resolve({ data: rows[0] ?? null, error: null, count: null }),
      then: (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) =>
        Promise.resolve(resolve()).then(res, rej),
    };
    return builder;
  };

  const client = {
    rpc: (name: string) => {
      calls.push(`rpc:${name}`);
      mocks.rpc(name);
      if (opts.rpcError !== undefined) return Promise.resolve({ data: null, error: opts.rpcError });
      return Promise.resolve({ data: opts.rpcData ?? [], error: null });
    },
    from: (table: string) => {
      calls.push(`from:${table}`);
      mocks.from(table);
      return makeBuilder(table);
    },
  };

  return { client, calls };
}

// ── fixtures ────────────────────────────────────────────────────────────────

type TestSource = Row & { id: string };

function makeSource(i: number): TestSource {
  const id = `00000000-0000-0000-0000-${String(i).padStart(12, "0")}`;
  return {
    id,
    name: `Source ${String(i).padStart(3, "0")}`,
    url: `https://example.com/${i}`,
    feed_url: `https://example.com/${i}/feed`,
    source_type: "rss",
    active: true,
    last_fetched_at: null,
    last_error: null,
    consecutive_errors: 0,
    last_success_at: null,
    created_at: "2026-01-01T00:00:00Z",
  };
}

function jsonResponse(res: Response) {
  return res.json() as Promise<Record<string, any>>;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.createClient.mockReturnValue(fakeClient({}).client);
});

describe("GET /api/sources", () => {
  it("issues a CONSTANT number of DB round-trips regardless of source count", async () => {
    // The whole point of #169: the route must not scale DB calls with N.
    for (const n of [1, 3, 45, 200]) {
      const sources = Array.from({ length: n }, (_, i) => makeSource(i));
      const { client, calls } = fakeClient(
        { sources },
        {
          rpcData: sources.map((s) => ({
            source_id: s.id,
            article_count: 7,
            latest_article_at: "2026-02-01T00:00:00Z",
          })),
        }
      );
      mocks.createClient.mockReturnValue(client);

      const res = await GET();
      expect(res.status).toBe(200);

      // Exactly one `sources` select + one aggregate RPC — never 2N+1.
      expect(calls).toEqual(["from:sources", "rpc:admin_source_stats"]);
      expect(calls).toHaveLength(2);
    }
  });

  it("maps article_count and latest_article_at from the aggregate RPC", async () => {
    const sources = [makeSource(1), makeSource(2), makeSource(3)];
    const { client } = fakeClient(
      { sources },
      {
        rpcData: [
          { source_id: sources[0].id, article_count: "12", latest_article_at: "2026-03-01T00:00:00Z" },
          { source_id: sources[1].id, article_count: 0, latest_article_at: null },
          // sources[2] absent from the RPC → must default to 0 / null
        ],
      }
    );
    mocks.createClient.mockReturnValue(client);

    const res = await GET();
    expect(res.status).toBe(200);
    const body = await jsonResponse(res);

    expect(body.sources).toHaveLength(3);
    const byId = Object.fromEntries(body.sources.map((s: Row) => [s.id, s]));

    expect(byId[sources[0].id]).toMatchObject({
      article_count: 12,
      latest_article_at: "2026-03-01T00:00:00Z",
    });
    expect(byId[sources[1].id]).toMatchObject({ article_count: 0, latest_article_at: null });
    expect(byId[sources[2].id]).toMatchObject({ article_count: 0, latest_article_at: null });

    // Response shape unchanged: every source field is still spread through.
    expect(byId[sources[0].id].name).toBe("Source 001");
    expect(byId[sources[0].id].feed_url).toBe("https://example.com/1/feed");
  });

  it("falls back to per-source queries when the aggregate RPC is unavailable", async () => {
    const sources = [makeSource(1), makeSource(2)];
    const content: Row[] = [
      { source_id: sources[0].id, published_at: "2026-01-01T00:00:00Z" },
      { source_id: sources[0].id, published_at: "2026-05-01T00:00:00Z" },
      { source_id: sources[1].id, published_at: "2026-04-01T00:00:00Z" },
    ];
    const { client, calls } = fakeClient(
      { sources, content },
      { rpcError: { code: "PGRST202", message: "Could not find the function public.admin_source_stats" } }
    );
    mocks.createClient.mockReturnValue(client);

    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const res = await GET();
    warn.mockRestore();

    expect(res.status).toBe(200);
    const body = await jsonResponse(res);
    const byId = Object.fromEntries(body.sources.map((s: Row) => [s.id, s]));

    // Counts + latest published_at are still correct via the fallback.
    expect(byId[sources[0].id]).toMatchObject({
      article_count: 2,
      latest_article_at: "2026-05-01T00:00:00Z",
    });
    expect(byId[sources[1].id]).toMatchObject({
      article_count: 1,
      latest_article_at: "2026-04-01T00:00:00Z",
    });

    // Fallback is the old 2N+1 shape: 1 sources select + the failed RPC +
    // 2 content calls per source.
    expect(calls.filter((c) => c === "from:sources")).toHaveLength(1);
    expect(calls.filter((c) => c === "from:content")).toHaveLength(sources.length * 2);
    expect(calls).toHaveLength(2 + sources.length * 2);
  });

  it("returns 500 when the sources query itself fails", async () => {
    const failing = {
      rpc: () => Promise.resolve({ data: [], error: null }),
      from: () => ({
        select: () => ({
          order: () => Promise.resolve({ data: null, error: { message: "boom" } }),
        }),
      }),
    };
    mocks.createClient.mockReturnValue(failing);

    const res = await GET();
    expect(res.status).toBe(500);
    expect((await jsonResponse(res)).error).toBe("boom");
  });
});

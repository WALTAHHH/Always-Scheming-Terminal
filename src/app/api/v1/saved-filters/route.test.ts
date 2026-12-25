import { describe, it, expect, vi, beforeEach } from "vitest";

const USER = "11111111-1111-1111-1111-111111111111";

const mocks = vi.hoisted(() => ({
  owner: "",
  savedFilters: true,
  saved: [] as Array<Record<string, unknown>>,
  content: [] as Array<Record<string, unknown>>,
  calls: [] as Array<[string, string, ...unknown[]]>,
}));

vi.mock("@/lib/api-auth", () => ({
  requireApiKey: vi.fn(async () => ({ ok: true, keyId: "k", owner: mocks.owner, limits: { savedFilters: mocks.savedFilters } })),
}));

vi.mock("@/lib/supabase", () => ({
  createServerClient: () => ({
    from: (table: string) => {
      let rows = table === "saved_filters" ? [...mocks.saved] : table === "content" ? [...mocks.content] : [];
      const chain: Record<string, unknown> = {};
      for (const n of ["select", "order", "range", "gte", "lte"]) {
        chain[n] = (...args: unknown[]) => {
          mocks.calls.push([table, n, ...args]);
          return chain;
        };
      }
      chain.eq = (c: string, v: unknown) => {
        mocks.calls.push([table, "eq", c, v]);
        if (table === "saved_filters") rows = rows.filter((r) => r[c] === v);
        return chain;
      };
      chain.then = (resolve: (v: unknown) => void) => resolve({ data: rows, error: null });
      return chain;
    },
  }),
}));

import { GET as list } from "./route";
import { GET as run } from "./[filter]/items/route";

const runReq = (filter: string, qs = "") =>
  run(new Request(`http://x/api/v1/saved-filters/x/items${qs}`), { params: Promise.resolve({ filter }) });

beforeEach(() => {
  mocks.owner = `user:${USER}`;
  mocks.calls = [];
  mocks.saved = [
    { id: "f1", user_id: USER, name: "AI", filters: { themes: ["ai"] }, created_at: null, updated_at: null },
    { id: "f2", user_id: "someone-else", name: "VR", filters: { themes: ["vr"] }, created_at: null, updated_at: null },
  ];
  mocks.savedFilters = true;
  mocks.content = [
    { id: "c1", title: "AI studio", body: null, url: "u1", published_at: "2026-12-10", importance_score: 0.4, tags: { theme: ["ai"] }, sources: { name: "VGC" } },
    { id: "c2", title: "VR headset", body: null, url: "u2", published_at: "2026-12-09", importance_score: 0.4, tags: { theme: ["vr"] }, sources: { name: "VGC" } },
  ];
});

describe("GET /api/v1/saved-filters", () => {
  it("lists the key owner's sets only", async () => {
    const body = await (await list(new Request("http://x/api/v1/saved-filters"))).json();
    expect(body.data.map((f: { name: string }) => f.name)).toEqual(["AI"]);
    expect(body.count).toBe(1);
  });

  it("gives a key with no account an empty list without querying", async () => {
    mocks.owner = "public";
    const body = await (await list(new Request("http://x/api/v1/saved-filters"))).json();
    expect(body).toEqual({ data: [], count: 0 });
    expect(mocks.calls).toEqual([]);
  });
});

describe("a plan without saved filters for agents", () => {
  it("gets a 403 that says what has them, before anything is read", async () => {
    mocks.savedFilters = false;
    for (const res of [await list(new Request("http://x/api/v1/saved-filters")), await runReq("AI")]) {
      expect(res.status).toBe(403);
      expect((await res.json()).error).toMatch(/Pro account/);
    }
    expect(mocks.calls).toEqual([]);
  });
});

describe("GET /api/v1/saved-filters/{filter}/items", () => {
  it("runs a set by name and returns only matching items", async () => {
    const res = await runReq("ai", "?limit=5&date_from=2026-12-01");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.saved_filter).toMatchObject({ id: "f1", name: "AI", description: "Theme: ai" });
    expect(body.data.map((i: { id: string }) => i.id)).toEqual(["c1"]);
    expect(body).toMatchObject({ count: 1, scanned: 2, scan_complete: true });
    expect(mocks.calls).toContainEqual(["content", "gte", "published_at", "2026-12-01"]);
  });

  it("404s for another user's set and 400s for bad parameters", async () => {
    expect((await runReq("VR")).status).toBe(404);
    expect((await runReq("AI", "?offset=10")).status).toBe(400);
    expect((await runReq("AI", "?date_from=yesterday")).status).toBe(400);
    expect((await runReq("AI", "?limit=0")).status).toBe(400);
  });
});

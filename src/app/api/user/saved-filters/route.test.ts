import { describe, it, expect, vi, beforeEach } from "vitest";

const USER = "11111111-1111-1111-1111-111111111111";
const OTHER = "22222222-2222-2222-2222-222222222222";

type Row = { id: string; user_id: string; name: string; filters: unknown; created_at: string; updated_at: string };

const mocks = vi.hoisted(() => ({
  userId: null as string | null,
  rows: [] as Row[],
  nextId: 1,
}));

vi.mock("@/lib/current-user", () => ({ currentUserId: vi.fn(async () => mocks.userId) }));

/** A tiny in-memory saved_filters table with the unique (user_id, lower(name)) index. */
vi.mock("@/lib/supabase", () => ({
  createServerClient: () => ({
    from: (table: string) => {
      expect(table).toBe("saved_filters");
      const filters: Array<[string, unknown]> = [];
      const matching = () => mocks.rows.filter((r) => filters.every(([c, v]) => (r as Record<string, unknown>)[c] === v));
      let mode: "select" | "count" | "delete" = "select";
      const chain: Record<string, unknown> = {
        select: (_cols: string, opts?: { head?: boolean }) => {
          if (opts?.head) mode = "count";
          return chain;
        },
        eq: (c: string, v: unknown) => {
          filters.push([c, v]);
          return chain;
        },
        order: () => chain,
        delete: () => {
          mode = "delete";
          return chain;
        },
        insert: (row: Omit<Row, "id" | "created_at" | "updated_at">) => ({
          select: () => ({
            single: async () => {
              if (mocks.rows.some((r) => r.user_id === row.user_id && r.name.toLowerCase() === row.name.toLowerCase())) {
                return { data: null, error: { code: "23505", message: "duplicate" } };
              }
              const stored = { ...row, id: `id-${mocks.nextId++}`, created_at: "t", updated_at: "t" };
              mocks.rows.push(stored);
              return { data: stored, error: null };
            },
          }),
        }),
        then: (resolve: (v: unknown) => void) => {
          const hit = matching();
          if (mode === "count") return resolve({ count: hit.length, error: null });
          if (mode === "delete") {
            mocks.rows = mocks.rows.filter((r) => !hit.includes(r));
            return resolve({ data: hit.map((r) => ({ id: r.id })), error: null });
          }
          return resolve({ data: hit, error: null });
        },
      };
      return chain;
    },
  }),
}));

import { GET, POST } from "./route";
import { DELETE } from "./[id]/route";

const post = (body: unknown) =>
  POST(new Request("http://x/api/user/saved-filters", { method: "POST", body: JSON.stringify(body) }) as never);
const del = (id: string) => DELETE(new Request("http://x", { method: "DELETE" }), { params: Promise.resolve({ id }) });

beforeEach(() => {
  mocks.userId = USER;
  mocks.rows = [];
  mocks.nextId = 1;
});

describe("/api/user/saved-filters", () => {
  it("needs a signed-in user for every verb", async () => {
    mocks.userId = null;
    expect((await GET()).status).toBe(401);
    expect((await post({ name: "x", filters: { themes: ["ai"] } })).status).toBe(401);
    expect((await del("33333333-3333-3333-3333-333333333333")).status).toBe(401);
  });

  it("saves a set, cleaned up, and lists only the caller's sets", async () => {
    mocks.rows.push({ id: "theirs", user_id: OTHER, name: "Theirs", filters: { themes: ["ai"] }, created_at: "t", updated_at: "t" });
    const res = await post({ name: "  Tencent  deals ", filters: { companies: ["Tencent", "Tencent"], mode: "and" } });
    expect(res.status).toBe(201);
    const { data } = await res.json();
    expect(data.name).toBe("Tencent deals");
    expect(data.filters.companies).toEqual(["Tencent"]);
    expect(mocks.rows.find((r) => r.id === data.id)?.user_id).toBe(USER);

    const list = await (await GET()).json();
    expect(list.data.map((f: { name: string }) => f.name)).toEqual(["Tencent deals"]);
  });

  it("refuses a bad name or filters with a 400 that says why", async () => {
    expect((await post({ name: "", filters: { themes: ["ai"] } })).status).toBe(400);
    const res = await post({ name: "x", filters: { colour: ["red"] } });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("filters.colour is not a filter");
    expect((await post({ name: "x", filters: {} })).status).toBe(400);
  });

  it("refuses a name the caller already uses, ignoring case", async () => {
    await post({ name: "AI", filters: { themes: ["ai"] } });
    const res = await post({ name: "ai", filters: { themes: ["vr"] } });
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe("name_taken");
  });

  it("stops at 20 sets", async () => {
    for (let i = 0; i < 20; i++) mocks.rows.push({ id: `r${i}`, user_id: USER, name: `n${i}`, filters: { themes: ["ai"] }, created_at: "t", updated_at: "t" });
    const res = await post({ name: "one more", filters: { themes: ["ai"] } });
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe("limit_reached");
  });

  it("deletes only the caller's own set", async () => {
    const theirs = "44444444-4444-4444-4444-444444444444";
    const mine = "55555555-5555-5555-5555-555555555555";
    mocks.rows.push({ id: theirs, user_id: OTHER, name: "Theirs", filters: {}, created_at: "t", updated_at: "t" });
    mocks.rows.push({ id: mine, user_id: USER, name: "Mine", filters: {}, created_at: "t", updated_at: "t" });
    expect((await del(theirs)).status).toBe(404);
    expect(mocks.rows.some((r) => r.id === theirs)).toBe(true);
    expect((await del(mine)).status).toBe(200);
    expect(mocks.rows.some((r) => r.id === mine)).toBe(false);
    expect((await del("not-a-uuid")).status).toBe(400);
  });
});

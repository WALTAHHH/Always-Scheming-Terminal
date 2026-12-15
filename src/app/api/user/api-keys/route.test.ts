import { describe, it, expect, vi, beforeEach } from "vitest";
import { createHash } from "crypto";

const mocks = vi.hoisted(() => ({
  userId: "11111111-1111-1111-1111-111111111111" as string | null,
  activeCount: 0,
  inserted: null as Record<string, unknown> | null,
  listFilters: [] as Array<[string, unknown]>,
  updateFilters: [] as Array<[string, unknown]>,
  updated: [] as Array<{ id: string }>,
  countFilters: [] as Array<[string, unknown]>,
  invited: true,
  role: "user" as string,
}));

vi.mock("@/lib/current-user", () => ({
  currentUserId: vi.fn(async () => mocks.userId),
  currentUser: vi.fn(async () => (mocks.userId ? { id: mocks.userId, email: "Matt@Example.com" } : null)),
}));

vi.mock("@/lib/supabase", () => ({
  createServerClient: vi.fn(() => ({
    from: (table: string) => ({
      select: (_cols: string, opts?: { head?: boolean }) => {
        if (table === "allowed_emails" || table === "profiles") {
          const chain = {
            eq: (col: string, val: unknown) => {
              if (table === "allowed_emails") expect([col, val]).toEqual(["email", "matt@example.com"]);
              return chain;
            },
            maybeSingle: async () => ({
              data: table === "allowed_emails" ? (mocks.invited ? { id: "a" } : null) : { role: mocks.role },
              error: null,
            }),
          };
          return chain;
        }
        if (opts?.head) {
          const chain = {
            eq: (col: string, val: unknown) => {
              mocks.countFilters.push([col, val]);
              return chain;
            },
            is: async () => ({ count: mocks.activeCount, error: null }),
          };
          return chain;
        }
        const chain = {
          eq: (col: string, val: unknown) => {
            mocks.listFilters.push([col, val]);
            return chain;
          },
          order: async () => ({ data: [{ id: "k1", label: "Mine · …abcd" }], error: null }),
        };
        return chain;
      },
      insert: (row: Record<string, unknown>) => {
        mocks.inserted = row;
        return {
          select: () => ({ single: async () => ({ data: { id: "new", label: row.label }, error: null }) }),
        };
      },
      update: () => {
        const chain = {
          eq: (col: string, val: unknown) => {
            mocks.updateFilters.push([col, val]);
            return chain;
          },
          is: () => chain,
          select: async () => ({ data: mocks.updated, error: null }),
        };
        return chain;
      },
    }),
  })),
}));

import { GET, POST } from "./route";
import { DELETE } from "./[id]/route";

const post = (body: unknown) =>
  POST(new Request("http://x/api/user/api-keys", { method: "POST", body: JSON.stringify(body) }));
const del = (id: string) => DELETE(new Request("http://x"), { params: Promise.resolve({ id }) });

beforeEach(() => {
  mocks.userId = "11111111-1111-1111-1111-111111111111";
  mocks.activeCount = 0;
  mocks.inserted = null;
  mocks.listFilters = [];
  mocks.updateFilters = [];
  mocks.updated = [];
  mocks.countFilters = [];
  mocks.invited = true;
  mocks.role = "user";
});

describe("/api/user/api-keys", () => {
  it("refuses every verb when signed out", async () => {
    mocks.userId = null;
    expect((await GET()).status).toBe(401);
    expect((await post({ name: "x" })).status).toBe(401);
    expect((await del("22222222-2222-2222-2222-222222222222")).status).toBe(401);
    expect(mocks.inserted).toBeNull();
  });

  it("lists only the caller's own keys", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    expect(mocks.listFilters).toContainEqual(["owner", "user:11111111-1111-1111-1111-111111111111"]);
  });

  it("creates a key, stores only its sha256 hash, and returns the raw key once", async () => {
    const res = await post({ name: "  Claude   Code " });
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.key).toMatch(/^ast_[0-9a-f]{48}$/);
    expect(mocks.inserted).toMatchObject({
      key_hash: createHash("sha256").update(body.key).digest("hex"),
      owner: "user:11111111-1111-1111-1111-111111111111",
      scopes: ["items:read"],
      rate_limit_rpm: 60,
    });
    expect(mocks.inserted!.label).toBe(`Claude Code · …${body.key.slice(-4)}`);
    expect(JSON.stringify(mocks.inserted)).not.toContain(body.key);
  });

  it("rejects a missing or overlong name", async () => {
    expect((await post({})).status).toBe(400);
    expect((await post({ name: "   " })).status).toBe(400);
    expect((await post({ name: "x".repeat(61) })).status).toBe(400);
    expect(mocks.inserted).toBeNull();
  });

  it("stops at three active keys, counting only the caller's", async () => {
    mocks.activeCount = 3;
    expect((await post({ name: "fourth" })).status).toBe(409);
    expect(mocks.inserted).toBeNull();
    expect(mocks.countFilters).toContainEqual(["owner", "user:11111111-1111-1111-1111-111111111111"]);
  });

  it("refuses accounts that are not invited, unless admin", async () => {
    mocks.invited = false;
    expect((await post({ name: "x" })).status).toBe(403);
    expect(mocks.inserted).toBeNull();
    mocks.role = "admin";
    expect((await post({ name: "x" })).status).toBe(201);
  });

  it("revokes only the caller's own key", async () => {
    mocks.updated = [{ id: "22222222-2222-2222-2222-222222222222" }];
    const res = await del("22222222-2222-2222-2222-222222222222");
    expect(res.status).toBe(200);
    expect(mocks.updateFilters).toContainEqual(["owner", "user:11111111-1111-1111-1111-111111111111"]);
    expect(mocks.updateFilters).toContainEqual(["id", "22222222-2222-2222-2222-222222222222"]);
  });

  it("answers 404 for someone else's key or a bad id", async () => {
    mocks.updated = [];
    expect((await del("22222222-2222-2222-2222-222222222222")).status).toBe(404);
    expect((await del("not-a-uuid")).status).toBe(404);
  });
});

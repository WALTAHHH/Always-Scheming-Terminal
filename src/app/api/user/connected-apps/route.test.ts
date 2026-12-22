import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const m = vi.hoisted(() => ({
  stage: "invited",
  userId: "u1" as string | null,
  allowed: true,
  fail: false,
  tables: {} as Record<string, Array<Record<string, unknown>>>,
}));

vi.mock("@/lib/current-user", () => ({ currentUserId: async () => m.userId }));
vi.mock("@/lib/mcp-oauth", async (original) => ({
  ...(await original<typeof import("@/lib/mcp-oauth")>()),
  get MCP_SIGN_IN_STAGE() {
    return m.stage;
  },
}));
// A small table store that applies the filters the code asks for.
vi.mock("@/lib/supabase", () => ({
  createServerClient: () => ({
    rpc: async () => ({ data: m.allowed, error: null }),
    from: (table: string) => {
      const tests: Array<(r: Row) => boolean> = [];
      let change: Row | null = null;
      let sort: [string, number] | null = null;
      const chain = {
        select: () => chain,
        order: (c: string, o: { ascending: boolean }) => ((sort = [c, o.ascending ? 1 : -1]), chain),
        update: (values: Row) => ((change = values), chain),
        eq: (c: string, v: unknown) => (tests.push((r) => r[c] === v), chain),
        is: (c: string, v: unknown) => (tests.push((r) => r[c] === v), chain),
        in: (c: string, v: unknown[]) => (tests.push((r) => v.includes(r[c])), chain),
        gt: (c: string, v: string) => (tests.push((r) => String(r[c]) > v), chain),
        then: (resolve: (v: unknown) => void) => {
          if (m.fail) return resolve({ data: null, error: { message: "secret detail" } });
          const rows = m.tables[table].filter((r) => tests.every((t) => t(r)));
          if (sort) rows.sort((a, b) => String(a[sort![0]]).localeCompare(String(b[sort![0]])) * sort![1]);
          if (change) for (const r of rows) Object.assign(r, change);
          resolve({ data: rows, error: null });
        },
      };
      return chain;
    },
  }),
}));

import { GET } from "./route";
import { DELETE } from "./[id]/route";

const ID = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const connection = (n: number, extra: Row = {}) => ({
  id: ID(n),
  user_id: "u1",
  app: "claude",
  created_at: "2026-12-01T00:00:00Z",
  last_used_at: null,
  revoked_at: null,
  ...extra,
});
const refresh = (n: number, extra: Row = {}) => ({
  connection_id: ID(n),
  kind: "refresh",
  used_at: null,
  expires_at: "2999-01-01T00:00:00Z",
  ...extra,
});
const end = (id: string) => DELETE(new Request("http://x"), { params: Promise.resolve({ id }) });

beforeEach(() => {
  m.stage = "invited";
  m.userId = "u1";
  m.allowed = true;
  m.fail = false;
  m.tables = {
    mcp_connections: [
      connection(1, { app: "chatgpt" }),
      connection(2, { user_id: "u2" }),
      connection(3, { revoked_at: "2026-12-02T00:00:00Z" }),
      connection(4),
      connection(5),
    ],
    mcp_tokens: [
      refresh(1),
      refresh(2),
      refresh(3),
      refresh(4, { expires_at: "2026-01-01T00:00:00Z" }),
      refresh(5, { used_at: "2026-12-02T00:00:00Z" }),
      refresh(5, { kind: "access" }),
    ],
  };
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("GET /api/user/connected-apps", () => {
  it("lists only the person's own connections that still work", async () => {
    const body = await (await GET()).json();
    expect(body.apps.map((a: { id: string; name: string }) => [a.id, a.name])).toEqual([[ID(1), "ChatGPT"]]);
    expect(body).toMatchObject({ can_connect: true, server_url: "https://terminal.always-scheming.com/api/mcp" });
  });

  it("puts the newest first", async () => {
    m.tables.mcp_connections = [connection(1), connection(2, { created_at: "2026-12-09T00:00:00Z" })];
    const body = await (await GET()).json();
    expect(body.apps.map((a: { id: string }) => a.id)).toEqual([ID(2), ID(1)]);
  });

  it("offers nothing while sign-in is off, and needs a session", async () => {
    m.stage = "off";
    m.fail = true; // the tables may not exist yet
    expect(await (await GET()).json()).toMatchObject({ apps: [], can_connect: false });
    m.userId = null;
    expect((await GET()).status).toBe(401);
  });

  it("does not leak a database error", async () => {
    m.fail = true;
    const res = await GET();
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain("secret detail");
  });
});

describe("DELETE /api/user/connected-apps/[id]", () => {
  it("ends the person's own connection, once, also while sign-in is off", async () => {
    m.stage = "off";
    expect((await end(ID(1))).status).toBe(200);
    expect(m.tables.mcp_connections[0].revoked_at).not.toBeNull();
    expect((await end(ID(1))).status).toBe(404);
  });

  it("does not touch someone else's, and needs a session", async () => {
    expect((await end(ID(2))).status).toBe(404);
    expect((await end("not-an-id")).status).toBe(404);
    m.userId = null;
    expect((await end(ID(1))).status).toBe(401);
    expect(m.tables.mcp_connections.filter((c) => c.revoked_at).length).toBe(1);
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";

const m = vi.hoisted(() => ({
  admin: true,
  found: true,
  updates: [] as Array<{ changes: unknown; id: unknown }>,
}));

vi.mock("@/lib/admin-auth", () => ({
  requireAdmin: async () =>
    m.admin ? { user: { id: "admin" } } : NextResponse.json({ error: "Forbidden" }, { status: 403 }),
}));
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    from: () => {
      let changes: unknown;
      const b = {
        update: (c: unknown) => { changes = c; return b; },
        eq: (_col: string, id: unknown) => { m.updates.push({ changes, id }); return b; },
        select: () => b,
        maybeSingle: async () => ({
          data: m.found ? { id: "x", canonical_name: "Disney", ...(changes as object) } : null,
          error: null,
        }),
      };
      return b;
    },
  }),
}));

import { PATCH } from "./route";

const id = "123e4567-e89b-12d3-a456-426614174000";
const req = (body: unknown) =>
  new NextRequest("http://x/api/admin/entities", { method: "PATCH", body: JSON.stringify(body) });

describe("PATCH /api/admin/entities", () => {
  beforeEach(() => {
    m.admin = true;
    m.found = true;
    m.updates = [];
  });

  it("refuses non-admins before touching the database", async () => {
    m.admin = false;
    expect((await PATCH(req({ id, ticker: "DIS", is_public: true }))).status).toBe(403);
    expect(m.updates).toHaveLength(0);
  });

  it("updates only the allowed fields", async () => {
    const res = await PATCH(req({ id, ticker: "dis", is_public: true, canonical_name: "Evil" }));
    expect(res.status).toBe(200);
    expect(m.updates).toEqual([{ changes: { ticker: "DIS", is_public: true }, id }]);
    expect((await res.json()).entity.ticker).toBe("DIS");
  });

  it("rejects a bad body", async () => {
    expect((await PATCH(req({ id: "nope", ticker: "DIS" }))).status).toBe(400);
    expect(m.updates).toHaveLength(0);
  });

  it("returns 404 for an unknown entity", async () => {
    m.found = false;
    expect((await PATCH(req({ id, ticker: "DIS", is_public: true }))).status).toBe(404);
  });
});

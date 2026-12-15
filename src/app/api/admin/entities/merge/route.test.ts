import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";

const m = vi.hoisted(() => ({
  admin: true,
  rpcError: null as null | { code: string; message: string },
  calls: [] as Array<{ fn: string; args: unknown }>,
}));

vi.mock("@/lib/admin-auth", () => ({
  requireAdmin: async () =>
    m.admin ? { user: { id: "admin" } } : NextResponse.json({ error: "Forbidden" }, { status: 403 }),
}));
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    rpc: async (fn: string, args: unknown) => {
      m.calls.push({ fn, args });
      return m.rpcError ? { data: null, error: m.rpcError } : { data: { source: "Scopely Explore", target: "Scopely", tags_moved: 4 }, error: null };
    },
  }),
}));

import { POST } from "./route";

const a = "123e4567-e89b-12d3-a456-426614174000";
const b = "223e4567-e89b-12d3-a456-426614174000";
const req = (body: unknown) =>
  new NextRequest("http://x/api/admin/entities/merge", { method: "POST", body: JSON.stringify(body) });

describe("POST /api/admin/entities/merge", () => {
  beforeEach(() => {
    m.admin = true;
    m.rpcError = null;
    m.calls = [];
  });

  it("refuses non-admins before touching the database", async () => {
    m.admin = false;
    expect((await POST(req({ source_id: a, target_id: b }))).status).toBe(403);
    expect(m.calls).toHaveLength(0);
  });

  it("merges through the database function", async () => {
    const res = await POST(req({ source_id: a, target_id: b }));
    expect(res.status).toBe(200);
    expect(m.calls).toEqual([{ fn: "admin_merge_entity", args: { p_source: a, p_target: b } }]);
    expect((await res.json()).result.tags_moved).toBe(4);
  });

  it.each([
    [{ source_id: a, target_id: a }],
    [{ source_id: "x", target_id: b }],
    [{}],
  ])("rejects %j without calling the database", async (body) => {
    expect((await POST(req(body))).status).toBe(400);
    expect(m.calls).toHaveLength(0);
  });

  it("says the migration is missing when the function doesn't exist", async () => {
    m.rpcError = { code: "PGRST202", message: "not found" };
    const res = await POST(req({ source_id: a, target_id: b }));
    expect(res.status).toBe(503);
    expect((await res.json()).error).toContain("031");
  });

  it("maps a missing entity to 404", async () => {
    m.rpcError = { code: "P0002", message: "Entity not found" };
    expect((await POST(req({ source_id: a, target_id: b }))).status).toBe(404);
  });
});

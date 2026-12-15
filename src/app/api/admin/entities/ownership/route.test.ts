import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";

type Err = null | { code: string; message: string };
const m = vi.hoisted(() => ({
  admin: true,
  error: null as Err,
  data: { id: "new-id" } as unknown,
  calls: [] as Array<{ op: string; args: unknown[] }>,
}));

vi.mock("@/lib/admin-auth", () => ({
  requireAdmin: async () =>
    m.admin ? { user: { id: "admin" } } : NextResponse.json({ error: "Forbidden" }, { status: 403 }),
}));

// A chainable fake of the Supabase query builder that records each call.
function builder() {
  const b: Record<string, unknown> = {};
  for (const op of ["insert", "update", "delete", "select", "eq", "is", "or", "in"]) {
    b[op] = (...args: unknown[]) => {
      m.calls.push({ op, args });
      return b;
    };
  }
  const done = async () => ({ data: m.error ? null : m.data, error: m.error });
  b.single = done;
  b.maybeSingle = done;
  b.then = (resolve: (v: unknown) => unknown) => resolve({ data: m.error ? null : [], error: m.error });
  return b;
}
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    from: (table: string) => {
      m.calls.push({ op: "from", args: [table] });
      return builder();
    },
  }),
}));

import { DELETE, GET, PATCH, POST } from "./route";

const JAGEX = "123e4567-e89b-12d3-a456-426614174000";
const CVC = "223e4567-e89b-12d3-a456-426614174000";
const req = (method: string, body?: unknown, qs = "") =>
  new NextRequest(`http://x/api/admin/entities/ownership${qs}`, {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const ops = () => m.calls.map((c) => c.op);

describe("/api/admin/entities/ownership", () => {
  beforeEach(() => {
    m.admin = true;
    m.error = null;
    m.data = { id: "new-id" };
    m.calls = [];
  });

  it.each([
    ["GET", () => GET(req("GET", undefined, `?entity_id=${JAGEX}`))],
    ["POST", () => POST(req("POST", { owner_id: CVC, owned_id: JAGEX, role: "co-owner" }))],
    ["PATCH", () => PATCH(req("PATCH", { id: JAGEX }))],
    ["DELETE", () => DELETE(req("DELETE", { id: JAGEX }))],
  ])("%s refuses non-admins before touching the database", async (_name, call) => {
    m.admin = false;
    expect((await call()).status).toBe(403);
    expect(m.calls).toHaveLength(0);
  });

  it("adds an owner", async () => {
    const res = await POST(req("POST", { owner_id: CVC, owned_id: JAGEX, role: "co-owner", since: "2024-04-30" }));
    expect(res.status).toBe(201);
    const insert = m.calls.find((c) => c.op === "insert");
    expect(insert?.args[0]).toEqual({
      owner_id: CVC,
      owned_id: JAGEX,
      role: "co-owner",
      stake_pct: null,
      since: "2024-04-30",
      source_url: null,
    });
  });

  it("rejects a bad body without calling the database", async () => {
    expect((await POST(req("POST", { owner_id: JAGEX, owned_id: JAGEX, role: "co-owner" }))).status).toBe(400);
    expect((await PATCH(req("PATCH", { id: "x" }))).status).toBe(400);
    expect((await PATCH(req("PATCH", { id: JAGEX, until: "soon" }))).status).toBe(400);
    expect((await DELETE(req("DELETE", {}))).status).toBe(400);
    expect((await GET(req("GET", undefined, "?entity_id=x"))).status).toBe(400);
    expect(m.calls).toHaveLength(0);
  });

  it("explains a second parent and a repeated owner", async () => {
    m.error = { code: "23505", message: 'duplicate key value violates unique constraint "entity_ownership_one_controlling"' };
    const second = await POST(req("POST", { owner_id: CVC, owned_id: JAGEX, role: "controlling" }));
    expect(second.status).toBe(409);
    expect((await second.json()).error).toMatch(/already has a current parent/);

    m.error = { code: "23505", message: 'duplicate key value violates unique constraint "entity_ownership_current_pair"' };
    const repeat = await POST(req("POST", { owner_id: CVC, owned_id: JAGEX, role: "co-owner" }));
    expect((await repeat.json()).error).toMatch(/already recorded/);
  });

  it("says the migration is missing when the table doesn't exist", async () => {
    m.error = { code: "PGRST205", message: "Could not find the table" };
    expect((await POST(req("POST", { owner_id: CVC, owned_id: JAGEX, role: "minority" }))).status).toBe(503);
    expect((await GET(req("GET", undefined, `?entity_id=${JAGEX}`))).status).toBe(503);
  });

  it("answers 500, not an empty list, when loading fails for another reason", async () => {
    m.error = { code: "57014", message: "statement timeout" };
    expect((await GET(req("GET", undefined, `?entity_id=${JAGEX}`))).status).toBe(500);
  });

  it("ends only a current ownership, today by default", async () => {
    const today = new Date().toISOString().slice(0, 10);
    expect((await PATCH(req("PATCH", { id: JAGEX }))).status).toBe(200);
    expect(m.calls.find((c) => c.op === "update")?.args[0]).toEqual({ until: today });
    expect(m.calls.find((c) => c.op === "is")?.args).toEqual(["until", null]);

    m.data = null;
    expect((await PATCH(req("PATCH", { id: JAGEX, until: "2025-01-01" }))).status).toBe(404);
  });

  it("removes a row", async () => {
    expect((await DELETE(req("DELETE", { id: JAGEX }))).status).toBe(200);
    expect(ops()).toContain("delete");
  });
});

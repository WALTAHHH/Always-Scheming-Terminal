import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";

const m = vi.hoisted(() => ({ admin: true, calls: [] as unknown[][], result: { data: null as unknown, error: null as unknown } }));
vi.mock("@/lib/admin-auth", () => ({
  requireAdmin: async () => (m.admin ? { userId: "a" } : NextResponse.json({ error: "Forbidden" }, { status: 403 })),
}));
vi.mock("@/lib/supabase", () => ({
  createServerClient: () => {
    const q: object = new Proxy({}, {
      get: (_, name: string) =>
        name === "then"
          ? (ok: (v: unknown) => void) => ok(m.result)
          : (...args: unknown[]) => { m.calls.push([name, ...args]); return q; },
    });
    return q;
  },
}));

import { DELETE, GET, PATCH, POST } from "./route";

const url = "http://x/api/admin/earnings-comparisons";
const req = (method: string, body?: unknown, query = "") =>
  new NextRequest(url + query, { method, body: body === undefined ? undefined : JSON.stringify(body) });
const doc = (date: string) => ({ period: "Q", date, url: "https://e.com/" });
const ID = "0b9f1c1e-0000-4000-8000-000000000001";
const change = { kind: "New", title: "T", before: "b", after: "a" };
const draft = { ticker: "U", document: "earnings release", earlier: doc("2026-08-06"), later: doc("2026-11-05"), model: "gemini-4-carbon", found: [change] };
const call = (name: string) => m.calls.find((c) => c[0] === name);

beforeEach(() => {
  m.admin = true;
  m.calls = [];
  m.result = { data: { id: ID }, error: null };
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("/api/admin/earnings-comparisons", () => {
  it("refuses non-admins on every method without touching the database", async () => {
    m.admin = false;
    const all = [await GET(), await POST(req("POST", draft)), await PATCH(req("PATCH", { id: ID, changes: [change] })), await DELETE(req("DELETE", undefined, "?id=" + ID))];
    expect(all.map((r) => r.status)).toEqual([403, 403, 403, 403]);
    expect(m.calls).toEqual([]);
  });

  it("saves a draft unpublished", async () => {
    expect((await POST(req("POST", draft))).status).toBe(201);
    const row = call("insert")![1];
    expect(row).toMatchObject({ ticker: "U", later_date: "2026-11-05" });
    expect(row).not.toHaveProperty("changes");
    expect(row).not.toHaveProperty("published_at");
  });

  it("explains a duplicate and a missing table", async () => {
    m.result = { data: null, error: { code: "23505", message: "" } };
    expect((await POST(req("POST", draft))).status).toBe(409);
    m.result = { data: null, error: { code: "PGRST205", message: "" } };
    const res = await GET();
    expect(res.status).toBe(503);
    expect((await res.json()).error).toContain("041");
  });

  it("publishes and unpublishes", async () => {
    expect((await PATCH(req("PATCH", { id: ID, changes: [change] }))).status).toBe(200);
    expect(call("update")![1]).toEqual({ changes: [change], published_at: expect.any(String) });
    m.calls = [];
    await PATCH(req("PATCH", { id: ID, changes: null }));
    expect(call("update")![1]).toEqual({ changes: null, published_at: null });
  });

  it("refuses an empty pick, and a missing one is not an unpublish", async () => {
    expect((await PATCH(req("PATCH", { id: ID, changes: [] }))).status).toBe(400);
    expect((await PATCH(req("PATCH", { id: ID }))).status).toBe(400);
    expect(m.calls).toEqual([]);
  });

  it("deletes only unpublished drafts", async () => {
    m.result = { data: [], error: null };
    expect((await DELETE(req("DELETE", undefined, "?id=" + ID))).status).toBe(404);
    expect(call("is")).toEqual(["is", "published_at", null]);
  });

  it("refuses an id that is not one, before the database does", async () => {
    expect((await PATCH(req("PATCH", { id: "1", changes: null }))).status).toBe(400);
    expect((await DELETE(req("DELETE", undefined, "?id=1"))).status).toBe(400);
    expect(m.calls).toEqual([]);
  });
});

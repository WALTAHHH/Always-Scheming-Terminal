import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";

const m = vi.hoisted(() => ({
  admin: true,
  calls: [] as unknown[][],
  tables: {} as Record<string, { data?: unknown; error?: unknown; count?: number }>,
  rpc: { data: { items: 3 } as unknown, error: null as unknown },
  applied: vi.fn(async () => ({ attempted: 2, tagged: 1, failed: 0 })),
}));
vi.mock("@/lib/admin-auth", () => ({
  requireAdmin: async () => (m.admin ? { userId: "a" } : NextResponse.json({ error: "Forbidden" }, { status: 403 })),
}));
vi.mock("@/lib/supabase", () => ({
  createServerClient: () => ({
    rpc: async (...args: unknown[]) => {
      m.calls.push(["rpc", ...args]);
      return m.rpc;
    },
    from: (table: string) => {
      const chain: Record<string, unknown> = {};
      let key = table;
      for (const name of ["select", "order", "eq", "in", "update", "upsert", "insert", "single", "limit"]) {
        chain[name] = (...args: unknown[]) => {
          m.calls.push([table, name, ...args]);
          // The "is 045 applied" probe and a new built-in row can be answered separately.
          if (name === "select" && args[0] === "builtin") key = `${table}:probe`;
          if (name === "insert") key = `${table}:insert`;
          return chain;
        };
      }
      chain.then = (ok: (v: unknown) => void) => {
        const a = m.tables[key] ?? (key.startsWith(table + ":") ? { data: null } : m.tables[table]) ?? { data: [] };
        return ok({ data: a.data ?? null, error: a.error ?? null, count: a.count ?? null });
      };
      return chain;
    },
  }),
}));
vi.mock("@/lib/custom-tags", async (original) => ({
  ...(await original<typeof import("@/lib/custom-tags")>()),
  applyTaxonomyToItems: m.applied,
}));

import { DELETE, GET, PATCH, POST } from "./route";

const url = "http://x/api/admin/custom-tags";
const req = (method: string, body?: unknown, query = "") =>
  new NextRequest(url + query, { method, body: body === undefined ? undefined : JSON.stringify(body) });
const devTools = { id: "t1", dimension: "theme", slug: "dev-tools", meaning: "Tools for developers", status: "active" };
const call = (table: string, name: string) => m.calls.find((c) => c[0] === table && c[1] === name);

beforeEach(() => {
  m.admin = true;
  m.calls = [];
  m.tables = { custom_tags: { data: [devTools] }, content_tags: { count: 4 } };
  m.rpc = { data: { items: 3 }, error: null };
  m.applied.mockClear();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("/api/admin/custom-tags", () => {
  it("refuses non-admins on every method without touching the database", async () => {
    m.admin = false;
    const all = [
      await GET(),
      await POST(req("POST", { dimension: "theme", slug: "x-y", meaning: "Meaning here" })),
      await PATCH(req("PATCH", { id: "t1", slug: "y" })),
      await DELETE(req("DELETE", undefined, "?id=t1")),
    ];
    expect(all.map((r) => r.status)).toEqual([403, 403, 403, 403]);
    expect(m.calls).toEqual([]);
  });

  it("lists added tags and every built-in tag with item counts", async () => {
    const aiRow = { id: "b1", dimension: "theme", slug: "machine-learning", meaning: "AI and ML", status: "active", builtin: "ai" };
    m.tables.custom_tags = { data: [devTools, aiRow] };
    const body = await (await GET()).json();
    expect(body.tags).toEqual([{ ...devTools, items: 4 }]);
    expect(body.builtinsEditable).toBe(true);
    expect(body.builtins.find((b: { builtin: string }) => b.builtin === "ai")).toEqual({
      dimension: "theme", builtin: "ai", slug: "machine-learning", meaning: "AI and ML", status: "active", locked: false, id: "b1", foldedInto: null, items: 4,
    });
    expect(body.builtins.find((b: { builtin: string }) => b.builtin === "earnings")).toMatchObject({ slug: "earnings", locked: true, id: null });
    expect(body.builtins.length).toBeGreaterThan(20);
  });

  it("says built-in tags cannot be edited before migration 045", async () => {
    m.tables["custom_tags:probe"] = { error: { code: "42703", message: "column custom_tags.builtin does not exist" } };
    expect((await (await GET()).json()).builtinsEditable).toBe(false);
    m.tables["custom_tags:insert"] = { error: { code: "42703", message: "column builtin does not exist" } };
    const res = await PATCH(req("PATCH", { dimension: "theme", builtin: "ai", slug: "machine-learning" }));
    expect(res.status).toBe(503);
    expect((await res.json()).error).toMatch(/migration 045/);
  });

  it("renames a built-in tag: makes its row with the code name, then renames on every item", async () => {
    const row = { id: "b1", dimension: "theme", slug: "ai", meaning: "x", status: "active", builtin: "ai" };
    m.tables["custom_tags:insert"] = { data: row };
    const res = await PATCH(req("PATCH", { dimension: "theme", builtin: "ai", slug: "machine-learning" }));
    expect(await res.json()).toMatchObject({ ok: true, renamed: 3 });
    expect(call("custom_tags", "insert")![2]).toMatchObject({ dimension: "theme", slug: "ai", builtin: "ai", status: "active" });
    expect(m.calls).toContainEqual(["rpc", "admin_rename_custom_tag", { p_id: "b1", p_slug: "machine-learning" }]);
  });

  it("turns a built-in tag off and back on, and can rename one back to its code name", async () => {
    const row = { id: "b1", dimension: "theme", slug: "machine-learning", meaning: "x", status: "active", builtin: "ai" };
    m.tables.custom_tags = { data: [row] };
    expect(await (await PATCH(req("PATCH", { id: "b1", status: "off" }))).json()).toMatchObject({ removed: 3 });
    expect(m.calls).toContainEqual(["rpc", "admin_remove_custom_tag", { p_id: "b1" }]);
    m.tables.custom_tags = { data: [{ ...row, status: "off" }] };
    m.calls = [];
    expect((await PATCH(req("PATCH", { id: "b1", status: "active", slug: "ai" }))).status).toBe(200);
    expect(call("custom_tags", "update")![2]).toMatchObject({ status: "active" });
    expect(m.calls).toContainEqual(["rpc", "admin_rename_custom_tag", { p_id: "b1", p_slug: "ai" }]);
  });

  it("lets a signal category be reworded but not renamed or turned off", async () => {
    const row = { id: "11111111-2222-3333-4444-000000000001", dimension: "category", slug: "earnings", meaning: "x", status: "active", builtin: "earnings" };
    m.tables.custom_tags = { data: [row] };
    const results = [
      await PATCH(req("PATCH", { id: row.id, slug: "results" })),
      await PATCH(req("PATCH", { id: row.id, status: "off" })),
      await DELETE(req("DELETE", undefined, `?id=${row.id}`)),
    ];
    expect(results.map((r) => r.status)).toEqual([400, 400, 400]);
    expect((await results[0].json()).error).toMatch(/Signals or importance scores/);
    expect(m.calls.find((c) => c[0] === "rpc")).toBeUndefined();
    expect((await PATCH(req("PATCH", { id: row.id, meaning: "Quarterly or yearly results" }))).status).toBe(200);
    expect(call("custom_tags", "update")![2]).toMatchObject({ meaning: "Quarterly or yearly results" });
  });

  it("does not remove anything when the tags cannot be read, so the lock still holds", async () => {
    m.tables.custom_tags = { error: { code: "XX000", message: "boom" } };
    expect((await DELETE(req("DELETE", undefined, "?id=11111111-2222-3333-4444-000000000001"))).status).toBe(500);
    expect(m.calls.find((c) => c[0] === "rpc")).toBeUndefined();
  });

  it("locks opinion and podcast too, because importance scores read them by name", async () => {
    const row = { id: "b9", dimension: "category", slug: "podcast", meaning: "x", status: "active", builtin: "podcast" };
    m.tables.custom_tags = { data: [row] };
    expect((await PATCH(req("PATCH", { id: "b9", slug: "audio" }))).status).toBe(400);
    expect((await PATCH(req("PATCH", { id: "b9", status: "off" }))).status).toBe(400);
  });

  it("refuses a built-in rename onto another tag's name or another code name", async () => {
    const row = { id: "b1", dimension: "theme", slug: "ai", meaning: "x", status: "active", builtin: "ai" };
    m.tables.custom_tags = { data: [devTools, row] };
    expect((await PATCH(req("PATCH", { id: "b1", slug: "dev-tools" }))).status).toBe(400);
    expect((await PATCH(req("PATCH", { id: "b1", slug: "esports" }))).status).toBe(400);
    expect((await PATCH(req("PATCH", { dimension: "theme", builtin: "nope" }))).status).toBe(404);
    expect(m.calls.find((c) => c[0] === "rpc")).toBeUndefined();
  });

  it("folds one tag into another, making the built-in rows it needs", async () => {
    const into = { id: "b2", dimension: "theme", slug: "ai-dev-tools", meaning: "x", status: "active", builtin: "ai-dev-tools" };
    m.tables.custom_tags = { data: [into] };
    m.tables["custom_tags:insert"] = { data: { id: "b1", dimension: "theme", slug: "ai-game-creation", meaning: "x", status: "active", builtin: "ai-game-creation" } };
    const res = await POST(req("POST", { action: "fold", from: { dimension: "theme", builtin: "ai-game-creation" }, into: { id: "b2" }, meaning: " Making games with AI " }));
    expect(await res.json()).toEqual({ ok: true, into: "ai-dev-tools", moved: 3 });
    expect(m.calls).toContainEqual(["rpc", "admin_fold_custom_tag", { p_from: "b1", p_into: "b2", p_meaning: "Making games with AI" }]);
  });

  it("refuses a fold that crosses types, targets itself or an off tag, or moves a tag code reads by name", async () => {
    const off = { id: "o1", dimension: "theme", slug: "indie", meaning: "x", status: "off", builtin: "indie" };
    const roundup = { id: "c1", dimension: "category", slug: "roundup", meaning: "x", status: "active" };
    m.tables.custom_tags = { data: [devTools, off, roundup] };
    const tries = [
      [{ id: "t1" }, { id: "c1" }],
      [{ id: "t1" }, { id: "t1" }],
      [{ id: "t1" }, { id: "o1" }],
      [{ dimension: "category", builtin: "earnings" }, { id: "c1" }],
      [{ dimension: "category", builtin: "podcast" }, { id: "c1" }],
      [{ id: "t1" }, undefined],
    ];
    for (const [from, into] of tries) expect((await POST(req("POST", { action: "fold", from, into }))).status, JSON.stringify([from, into])).toBe(400);
    expect(m.calls.find((c) => c[0] === "rpc" || c[1] === "insert")).toBeUndefined();
  });

  it("says to run migration 049 when folding is not in the database yet", async () => {
    m.tables.custom_tags = { data: [devTools, { ...devTools, id: "t2", slug: "tools" }] };
    m.rpc = { data: null, error: { code: "PGRST202", message: "Could not find the function" } };
    const res = await POST(req("POST", { action: "fold", from: { id: "t1" }, into: { id: "t2" } }));
    expect(res.status).toBe(503);
    expect((await res.json()).error).toMatch(/migration 049/);
  });

  it("turning a folded built-in tag back on, or adding a folded name again, ends the fold", async () => {
    m.tables.custom_tags = { data: [{ id: "b1", dimension: "theme", slug: "indie", meaning: "x", status: "off", builtin: "indie", merged_into: "t1" }] };
    await PATCH(req("PATCH", { id: "b1", status: "active" }));
    expect(call("custom_tags", "update")![2]).toMatchObject({ status: "active", merged_into: null });
    m.tables.custom_tags = { data: [{ ...devTools, status: "dismissed", merged_into: "b1" }] };
    await POST(req("POST", { dimension: "theme", slug: "dev-tools", meaning: "Tools for developers" }));
    expect(call("custom_tags", "upsert")![2]).toMatchObject({ status: "active", merged_into: null });
  });

  it("says when migration 044 has not run", async () => {
    m.tables.custom_tags = { error: { code: "PGRST205", message: "Could not find the table 'public.custom_tags' in the schema cache" } };
    expect(await (await GET()).json()).toEqual({ tags: [], builtins: [], missing: true, builtinsEditable: false });
    const res = await POST(req("POST", { dimension: "theme", slug: "creator-tools", meaning: "Tools for creators" }));
    expect(res.status).toBe(503);
    expect((await res.json()).error).toMatch(/migration 044/);
  });

  it("adds a tag and re-tags the suggested items", async () => {
    m.tables.custom_tags = { data: [devTools] };
    const res = await POST(req("POST", { dimension: "theme", slug: "creator-tools", meaning: " Tools for creators ", item_ids: ["a", "b", 3] }));
    expect(res.status).toBe(201);
    expect(call("custom_tags", "upsert")![2]).toMatchObject({
      dimension: "theme",
      slug: "creator-tools",
      meaning: "Tools for creators",
      status: "active",
    });
    expect(m.applied).toHaveBeenCalledWith(expect.anything(), ["a", "b"], "theme", "creator-tools", expect.anything(), expect.anything());
    expect((await res.json()).applied).toEqual({ attempted: 2, tagged: 1, failed: 0 });
  });

  it("refuses built-in names, names in use, bad names and missing meanings", async () => {
    const statuses = await Promise.all([
      POST(req("POST", { dimension: "theme", slug: "ai", meaning: "Artificial intelligence" })),
      POST(req("POST", { dimension: "theme", slug: "dev-tools", meaning: "Again" })),
      POST(req("POST", { dimension: "theme", slug: "Dev Tools", meaning: "Tools" })),
      POST(req("POST", { dimension: "platform", slug: "fridge", meaning: "Smart fridges" })),
      POST(req("POST", { dimension: "theme", slug: "x-y", meaning: "" })),
    ]);
    expect(statuses.map((r) => r.status)).toEqual([400, 400, 400, 400, 400]);
    expect(call("custom_tags", "upsert")).toBeUndefined();
  });

  it("remembers a dismissed suggestion without re-tagging anything", async () => {
    const res = await POST(req("POST", { action: "dismiss", dimension: "category", slug: "Deals & Sales", meaning: "Store discounts" }));
    expect(res.status).toBe(201);
    expect(call("custom_tags", "upsert")![2]).toMatchObject({ slug: "deals-and-sales", status: "dismissed" });
    expect(m.applied).not.toHaveBeenCalled();
  });

  it("renames through the database function, so every item follows", async () => {
    const res = await PATCH(req("PATCH", { id: "t1", slug: "creator-tools", meaning: "Tools for creators" }));
    expect(await res.json()).toEqual({ ok: true, id: "t1", renamed: 3, removed: 0 });
    expect(m.calls).toContainEqual(["rpc", "admin_rename_custom_tag", { p_id: "t1", p_slug: "creator-tools" }]);
    expect(call("custom_tags", "update")![2]).toMatchObject({ meaning: "Tools for creators" });
  });

  it("refuses a rename onto a built-in name and an unknown id", async () => {
    expect((await PATCH(req("PATCH", { id: "t1", slug: "ai" }))).status).toBe(400);
    expect((await PATCH(req("PATCH", { id: "zz", slug: "x-y" }))).status).toBe(404);
    expect(m.calls.find((c) => c[0] === "rpc")).toBeUndefined();
  });

  it("answers 404 for an id that is not a uuid, without calling the database", async () => {
    expect((await DELETE(req("DELETE", undefined, "?id=nope"))).status).toBe(404);
    expect(m.calls).toEqual([]);
  });

  it("removes a tag from every item through the database function", async () => {
    const id = "11111111-2222-3333-4444-555555555555";
    const res = await DELETE(req("DELETE", undefined, `?id=${id}`));
    expect(await res.json()).toEqual({ ok: true, removed: 3 });
    expect(m.calls).toContainEqual(["rpc", "admin_remove_custom_tag", { p_id: id }]);
  });
});

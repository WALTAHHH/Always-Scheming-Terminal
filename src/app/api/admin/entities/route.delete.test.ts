import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";

const m = vi.hoisted(() => ({
  admin: true,
  entity: { id: "123e4567-e89b-12d3-a456-426614174000", canonical_name: "Capcom" } as null | { id: string; canonical_name: string },
  aliases: [] as Array<{ id: string; alias: string; alias_type: string | null }>,
  deleted: [] as unknown[],
  unlinks: [] as Array<Record<string, unknown>>,
  unlinkFails: false,
}));

vi.mock("@/lib/admin-auth", () => ({
  requireAdmin: async () =>
    m.admin ? { user: { id: "admin" } } : NextResponse.json({ error: "Forbidden" }, { status: 403 }),
}));
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    from: (table: string) => {
      const filters: Record<string, unknown> = {};
      let op = "select";
      const b: Record<string, unknown> = {
        select: () => b,
        delete: () => { op = "delete"; return b; },
        update: (c: unknown) => { op = "update"; filters.changes = c; return b; },
        eq: (col: string, v: unknown) => {
          filters[col] = v;
          if (table === "entity_aliases" && op === "select") return Promise.resolve({ data: m.aliases, error: null });
          if (table === "entity_aliases" && op === "delete") { m.deleted.push(v); return Promise.resolve({ error: null }); }
          return b;
        },
        ilike: (_c: string, v: unknown) => { filters.ilike = v; return b; },
        maybeSingle: async () => ({ data: m.entity, error: null }),
        then: (resolve: (r: unknown) => void) => {
          m.unlinks.push({ ...filters });
          resolve(m.unlinkFails ? { data: null, error: { message: "boom" } } : { data: [{ id: "t1" }, { id: "t2" }], error: null });
        },
      };
      return b;
    },
  }),
}));

import { DELETE } from "./route";

const entity_id = "123e4567-e89b-12d3-a456-426614174000";
const req = (body: unknown) =>
  new NextRequest("http://x/api/admin/entities", { method: "DELETE", body: JSON.stringify(body) });

describe("DELETE /api/admin/entities (remove alias)", () => {
  beforeEach(() => {
    m.admin = true;
    m.entity = { id: entity_id, canonical_name: "Capcom" };
    m.aliases = [
      { id: "a1", alias: "Capcom", alias_type: "canonical" },
      { id: "a2", alias: "Monster Hunter", alias_type: "common" },
    ];
    m.deleted = [];
    m.unlinks = [];
    m.unlinkFails = false;
  });

  it("removes nothing when unlinking the tags fails", async () => {
    m.unlinkFails = true;
    const res = await DELETE(req({ entity_id, alias: "Monster Hunter" }));
    expect(res.status).toBe(500);
    expect(m.deleted).toHaveLength(0);
  });

  it("won't remove the entity's own name in another case either", async () => {
    m.aliases.push({ id: "a4", alias: "CAPCOM", alias_type: "common" });
    expect((await DELETE(req({ entity_id, alias: "CAPCOM" }))).status).toBe(400);
    expect(m.deleted).toHaveLength(0);
  });

  it("refuses non-admins before touching the database", async () => {
    m.admin = false;
    expect((await DELETE(req({ entity_id, alias: "Monster Hunter" }))).status).toBe(403);
    expect(m.deleted).toHaveLength(0);
  });

  it("removes the alias and unlinks only this entity's matching company tags", async () => {
    const res = await DELETE(req({ entity_id, alias: "Monster Hunter" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, unlinked: 2 });
    expect(m.deleted).toEqual(["a2"]);
    expect(m.unlinks).toEqual([
      { changes: { entity_id: null }, entity_id, dimension: "company", ilike: "Monster Hunter" },
    ]);
  });

  it("won't remove the entity's own name", async () => {
    const res = await DELETE(req({ entity_id, alias: "Capcom" }));
    expect(res.status).toBe(400);
    expect(m.deleted).toHaveLength(0);
  });

  it("404s for an alias the entity doesn't have", async () => {
    expect((await DELETE(req({ entity_id, alias: "Sonic" }))).status).toBe(404);
    expect(m.deleted).toHaveLength(0);
  });

  it("keeps tags linked when another alias still matches the same text", async () => {
    m.aliases.push({ id: "a3", alias: "monster hunter", alias_type: "common" });
    const res = await DELETE(req({ entity_id, alias: "Monster Hunter" }));
    expect(await res.json()).toMatchObject({ ok: true, unlinked: 0 });
    expect(m.unlinks).toHaveLength(0);
  });

  it("rejects a bad body", async () => {
    expect((await DELETE(req({ entity_id: "x", alias: "y" }))).status).toBe(400);
  });
});

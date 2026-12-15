import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";

const m = vi.hoisted(() => ({
  admin: true,
  existing: [] as Array<{ canonical_name: string }>,
  aliasOwner: [] as Array<{ alias: string; entities: { canonical_name: string } }>,
  ilikes: [] as Array<{ table: string; col: string; value: string }>,
  entityInsertError: null as null | { code: string },
  aliasInsertError: null as null | { code: string },
  inserts: [] as Array<{ table: string; row: unknown }>,
  link: vi.fn(),
}));

vi.mock("@/lib/admin-auth", () => ({
  requireAdmin: async () =>
    m.admin ? { user: { id: "admin" } } : NextResponse.json({ error: "Forbidden" }, { status: 403 }),
}));
vi.mock("@/lib/entity-tag-link", async (orig) => ({
  ...(await orig<typeof import("@/lib/entity-tag-link")>()),
  linkCompanyTagsToEntity: m.link,
}));
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    from: (table: string) => {
      let row: unknown;
      const b = {
        select: () => b,
        ilike: (col: string, value: string) => {
          m.ilikes.push({ table, col, value });
          if (table === "entity_aliases") return { limit: async () => ({ data: m.aliasOwner, error: null }) };
          return Promise.resolve({ data: m.existing, error: null });
        },
        insert: (r: unknown) => {
          row = r;
          m.inserts.push({ table, row: r });
          if (table === "entity_aliases") return Promise.resolve({ error: m.aliasInsertError });
          return b;
        },
        single: async () =>
          m.entityInsertError
            ? { data: null, error: m.entityInsertError }
            : { data: { id: "new-id", canonical_name: (row as { canonical_name: string }).canonical_name }, error: null },
      };
      return b;
    },
  }),
}));

import { POST } from "./route";

const req = (body: unknown) =>
  new NextRequest("http://x/api/admin/entities", { method: "POST", body: JSON.stringify(body) });

describe("POST /api/admin/entities", () => {
  beforeEach(() => {
    m.admin = true;
    m.existing = [];
    m.aliasOwner = [];
    m.ilikes = [];
    m.entityInsertError = null;
    m.aliasInsertError = null;
    m.inserts = [];
    m.link.mockReset().mockResolvedValue({ linked: 19 });
  });

  it("refuses non-admins before touching the database", async () => {
    m.admin = false;
    const res = await POST(req({ canonical_name: "Disney" }));
    expect(res.status).toBe(403);
    expect(m.inserts).toHaveLength(0);
  });

  it("creates the entity, its canonical alias, and links the tags", async () => {
    const res = await POST(req({ canonical_name: "Disney" }));
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ ok: true, entity: "Disney", linked: 19, warning: null });
    expect(m.inserts.map((i) => i.table)).toEqual(["entities", "entity_aliases"]);
    expect(m.inserts[1].row).toEqual({ entity_id: "new-id", alias: "Disney", alias_type: "canonical" });
    expect(m.link).toHaveBeenCalledWith(expect.anything(), "new-id", "Disney");
  });

  it("refuses a name that already exists, ignoring case", async () => {
    m.existing = [{ canonical_name: "Capcom" }];
    const res = await POST(req({ canonical_name: "capcom" }));
    expect(res.status).toBe(409);
    expect((await res.json()).error).toContain("Capcom");
    expect(m.inserts).toHaveLength(0);
  });

  it("rejects an invalid body", async () => {
    const res = await POST(req({ canonical_name: "" }));
    expect(res.status).toBe(400);
  });

  it("refuses a name that is already another entity's alias, ignoring case", async () => {
    m.aliasOwner = [{ alias: "disney", entities: { canonical_name: "The Walt Disney Company" } }];
    const res = await POST(req({ canonical_name: "Disney" }));
    expect(res.status).toBe(409);
    expect((await res.json()).error).toContain("The Walt Disney Company");
    expect(m.inserts).toHaveLength(0);
    expect(m.link).not.toHaveBeenCalled();
  });

  it("escapes LIKE wildcards in the duplicate checks", async () => {
    await POST(req({ canonical_name: "100%_Games" }));
    expect(m.ilikes.map((i) => i.value)).toEqual(["100\\%\\_Games", "100\\%\\_Games"]);
  });

  it("only inserts the allowed columns", async () => {
    await POST(req({ canonical_name: "Atari", id: "evil", parent_id: "x", description: "y", is_public: true, ticker: "atar" }));
    expect(m.inserts[0].row).toEqual({
      canonical_name: "Atari", entity_type: "company", segment: null, is_public: true, ticker: "ATAR", exchange: null,
    });
  });

  it("still succeeds, with a warning, if the alias insert races and fails", async () => {
    m.aliasInsertError = { code: "23505" };
    const res = await POST(req({ canonical_name: "Atari" }));
    expect(res.status).toBe(201);
    expect((await res.json()).warning).toContain("another entity");
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({
  insertError: null as null | { code: string; message: string },
  owner: null as null | { entity_id: string; entities: { canonical_name: string } },
  link: vi.fn(),
}));

vi.mock("@/lib/admin-auth", () => ({ requireAdmin: async () => ({ user: { id: "admin" } }) }));
vi.mock("@/lib/entity-tag-link", () => ({ linkCompanyTagsToEntity: m.link }));
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    from: (table: string) => {
      const b = {
        select: () => b,
        ilike: () => b,
        eq: () => b,
        maybeSingle: async () =>
          table === "entities"
            ? { data: { id: "cap-id", canonical_name: "Capcom" }, error: null }
            : { data: m.owner, error: null },
        insert: async () => ({ error: m.insertError }),
      };
      return b;
    },
  }),
}));

import { POST } from "./route";

function req(body: unknown) {
  return new NextRequest("http://x/api/v1/entity-aliases", { method: "POST", body: JSON.stringify(body) });
}

describe("POST /api/v1/entity-aliases", () => {
  beforeEach(() => {
    m.insertError = null;
    m.owner = null;
    m.link.mockReset().mockResolvedValue({ linked: 17 });
  });

  it("saves a new alias and links matching tags", async () => {
    const res = await POST(req({ alias: "Capcom Co", canonical_name: "Capcom" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, alreadyExisted: false, linked: 17 });
    expect(m.link).toHaveBeenCalledWith(expect.anything(), "cap-id", "Capcom");
  });

  it("still links tags when the alias already belongs to the same entity", async () => {
    m.insertError = { code: "23505", message: "duplicate" };
    m.owner = { entity_id: "cap-id", entities: { canonical_name: "Capcom" } };
    const res = await POST(req({ alias: "Capcom", canonical_name: "Capcom" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, alreadyExisted: true, linked: 17 });
    expect(m.link).toHaveBeenCalledOnce();
  });

  it("refuses an alias owned by another entity and names that entity", async () => {
    m.insertError = { code: "23505", message: "duplicate" };
    m.owner = { entity_id: "sega-id", entities: { canonical_name: "Sega" } };
    const res = await POST(req({ alias: "Capcom", canonical_name: "Capcom" }));
    expect(res.status).toBe(409);
    expect((await res.json()).error).toContain("Sega");
    expect(m.link).not.toHaveBeenCalled();
  });
});

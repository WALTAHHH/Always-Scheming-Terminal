import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ owner: "user:1", entities: [] as unknown[], find: vi.fn() }));

vi.mock("@/lib/api-auth", () => ({ requireApiKey: async () => ({ ok: true, keyId: "k", owner: m.owner, limits: { recentOnly: m.owner === "public" } }) }));
vi.mock("@/lib/new-stories", async (original) => ({
  ...(await original<typeof import("@/lib/new-stories")>()),
  findNewStories: m.find,
}));
vi.mock("@/lib/custom-tags", async (original) => ({
  ...(await original<typeof import("@/lib/custom-tags")>()),
  getActiveTaxonomy: async () => ({ themes: { "dev-tools": "Tools for developers" }, categories: {} }),
}));
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => {
    const chain: Record<string, unknown> = {};
    for (const name of ["from", "select", "ilike", "eq"]) chain[name] = () => chain;
    chain.limit = async () => ({ data: m.entities, error: null });
    return chain;
  },
}));

import { GET } from "./route";

const get = (qs = "") => GET(new Request(`http://x/api/v1/new-stories${qs}`));

beforeEach(() => {
  m.owner = "user:1";
  m.entities = [];
  m.find.mockReset().mockResolvedValue({ result: { stories: [], cursor: "c" }, shortened: false });
});

describe("GET /api/v1/new-stories", () => {
  it("passes the company, theme and limit on, and answers with the cursor", async () => {
    m.entities = [{ id: "rb", canonical_name: "Roblox" }];
    const res = await get("?company=RBLX&theme=world-models&limit=5&since=2026-12-01");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ stories: [], cursor: "c" });
    expect(m.find.mock.calls[0][1]).toMatchObject({ entityId: "rb", theme: "world-models", limit: 5, recentOnly: false, start: { at: "2026-12-01T00:00:00.000Z" } });
  });

  it("accepts a theme an admin added in Admin > Tags", async () => {
    const res = await get("?theme=dev-tools");
    expect(res.status).toBe(200);
    expect(m.find.mock.calls[0][1]).toMatchObject({ theme: "dev-tools" });
  });

  it("answers 400 and reads nothing for a parameter it cannot use", async () => {
    for (const qs of ["?offset=5", "?since=soon", "?cursor=x", "?theme=nope", "?limit=0", "?company=Nobody"]) {
      expect((await get(qs)).status, qs).toBe(400);
    }
    expect(m.find).not.toHaveBeenCalled();
  });

  it("limits the demo key and says so when that shortened the answer", async () => {
    m.owner = "public";
    m.find.mockResolvedValue({ result: { stories: [], cursor: "c" }, shortened: true });
    expect((await (await get("?since=2026-01-01")).json()).notice).toMatch(/last 7 days/);
    expect(m.find.mock.calls[0][1]).toMatchObject({ recentOnly: true });
  });

  it("answers 500, without the database's own words, when the read fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    m.find.mockRejectedValue(new Error("relation content"));
    const res = await get();
    expect(res.status).toBe(500);
    expect((await res.json()).error).not.toMatch(/relation/);
  });
});

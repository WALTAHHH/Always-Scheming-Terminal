import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";

const m = vi.hoisted(() => ({ admin: true, add: vi.fn(), remove: vi.fn() }));
vi.mock("@/lib/admin-auth", () => ({
  requireAdmin: async () => (m.admin ? { userId: "a" } : NextResponse.json({ error: "Forbidden" }, { status: 403 })),
}));
vi.mock("@/lib/supabase", () => ({ createServerClient: () => ({}) }));
vi.mock("@/lib/add-story", () => ({ addStory: m.add, removeStory: m.remove }));

import { DELETE, POST } from "./route";

const url = "http://x/api/admin/add-story";
const post = (body: string) => new NextRequest(url, { method: "POST", body });
const del = (id: string) => new NextRequest(`${url}?id=${id}`, { method: "DELETE" });
const ID = "0b0e7a52-9a3e-4a51-8f0e-111111111111";

beforeEach(() => {
  m.admin = true;
  m.add.mockReset().mockResolvedValue({ status: "added" });
  m.remove.mockReset().mockResolvedValue(true);
});

describe("/api/admin/add-story", () => {
  it("is for admins only", async () => {
    m.admin = false;
    expect((await POST(post('{"url":"https://e.com/a"}'))).status).toBe(403);
    expect((await DELETE(del(ID))).status).toBe(403);
    expect(m.add).not.toHaveBeenCalled();
    expect(m.remove).not.toHaveBeenCalled();
  });

  it.each([["added", 201], ["exists", 409], ["needs_details", 422], ["invalid", 400]])("answers %s with %i", async (status, code) => {
    m.add.mockResolvedValue({ status });
    expect((await POST(post('{"url":"https://e.com/a"}'))).status).toBe(code);
  });

  it("refuses a body that is not JSON, and an id that is not one", async () => {
    expect((await POST(post("nope"))).status).toBe(400);
    expect((await DELETE(del("x"))).status).toBe(400);
    expect(m.remove).not.toHaveBeenCalled();
  });

  it("says when there was nothing to remove", async () => {
    expect((await DELETE(del(ID))).status).toBe(200);
    m.remove.mockResolvedValue(false);
    expect((await DELETE(del(ID))).status).toBe(404);
  });
});

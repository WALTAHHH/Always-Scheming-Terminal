import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";

const m = vi.hoisted(() => ({
  admin: true,
  prompt: "",
  reply: { text: "" } as { text: string } | { error: string },
}));
vi.mock("@/lib/admin-auth", () => ({
  requireAdmin: async () => (m.admin ? { userId: "a" } : NextResponse.json({ error: "Forbidden" }, { status: 403 })),
}));
vi.mock("@/lib/supabase", () => ({ createServerClient: () => ({}) }));
vi.mock("@/lib/custom-tags", async (original) => ({
  ...(await original<typeof import("@/lib/custom-tags")>()),
  loadCustomTags: async () => ({
    tags: [
      { id: "1", dimension: "theme", slug: "dev-tools", meaning: "Tools", status: "active" },
      { id: "2", dimension: "category", slug: "deals", meaning: "Sales", status: "dismissed" },
    ],
    missing: false,
  }),
  getActiveTaxonomy: async () => ({ themes: { "dev-tools": "Tools" }, categories: {} }),
}));
vi.mock("@/lib/tag-suggestions", async (original) => ({
  ...(await original<typeof import("@/lib/tag-suggestions")>()),
  loadSuggestInput: async () => ({
    untagged: [1, 2, 3].map((n) => ({ id: `u${n}`, title: `Item ${n}`, body: null, tags: [] })),
    tagged: [],
  }),
  requestSuggestions: async (prompt: string) => {
    m.prompt = prompt;
    return m.reply;
  },
}));

import { POST } from "./route";

beforeEach(() => {
  m.admin = true;
  vi.stubEnv("GOOGLE_AI_API_KEY", "k");
});
afterEach(() => vi.unstubAllEnvs());

describe("POST /api/admin/tag-suggestions", () => {
  it("refuses non-admins", async () => {
    m.admin = false;
    expect((await POST()).status).toBe(403);
  });

  it("needs the AI key", async () => {
    vi.stubEnv("GOOGLE_AI_API_KEY", "");
    expect((await POST()).status).toBe(503);
  });

  it("returns suggestions, skipping names already added or dismissed", async () => {
    const refs = ["U1", "U2", "U3"];
    m.reply = {
      text: JSON.stringify({
        suggestions: [
          { dimension: "theme", slug: "dev-tools", meaning: "dup", kind: "untagged", refs },
          { dimension: "category", slug: "deals", meaning: "dismissed", kind: "untagged", refs },
          { dimension: "theme", slug: "3d-art-tools", meaning: "Tools for 3D art", kind: "untagged", refs },
        ],
      }),
    };
    const res = await POST();
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.suggestions.map((s: { slug: string }) => s.slug)).toEqual(["3d-art-tools"]);
    expect(body.considered).toEqual({ untagged: 3, tagged: 0 });
    expect(m.prompt).toContain("do not propose again: deals");
  });

  it("reports an AI failure as 502", async () => {
    m.reply = { error: "Gemini 429" };
    const res = await POST();
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: "Gemini 429" });
  });
});

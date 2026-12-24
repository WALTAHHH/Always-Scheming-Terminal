import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";
import { MAX_DOCUMENT_CHARS } from "@/lib/earnings-diff";

const m = vi.hoisted(() => ({ admin: true, compare: vi.fn() }));
vi.mock("@/lib/admin-auth", () => ({
  requireAdmin: async () => (m.admin ? { userId: "admin" } : NextResponse.json({ error: "Forbidden" }, { status: 403 })),
}));
vi.mock("@/lib/earnings-diff", async (original) => ({
  ...(await original<typeof import("@/lib/earnings-diff")>()),
  compareEarningsDocuments: m.compare,
}));

import { POST } from "./route";

const good = { earlier: "a", later: "b", model: "gemini-3.8-flash" };
const post = (body: unknown) =>
  POST(new NextRequest("http://x/api/admin/earnings-diff-preview", { method: "POST", body: JSON.stringify(body) }));

describe("POST /api/admin/earnings-diff-preview", () => {
  beforeEach(() => {
    m.admin = true;
    m.compare.mockReset().mockResolvedValue({ changes: [], rejected: [] });
    vi.stubEnv("GOOGLE_AI_API_KEY", "key");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("refuses non-admins before calling Gemini", async () => {
    m.admin = false;
    expect((await post(good)).status).toBe(403);
    expect(m.compare).not.toHaveBeenCalled();
  });

  it.each([
    [{ ...good, earlier: " " }],
    [{ ...good, later: 5 }],
    [{ ...good, later: "x".repeat(MAX_DOCUMENT_CHARS + 1) }],
    [{ ...good, model: "../other" }],
    [null],
  ])("refuses bad input %#", async (body) => {
    expect((await post(body)).status).toBe(400);
    expect(m.compare).not.toHaveBeenCalled();
  });

  it("returns the comparison", async () => {
    const res = await post(good);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ changes: [], rejected: [] });
    expect(m.compare).toHaveBeenCalledWith("a", "b", "gemini-3.8-flash", "key");
  });

  it("says when the key is missing or Gemini fails", async () => {
    m.compare.mockResolvedValue({ error: "Gemini 429" });
    expect((await post(good)).status).toBe(502);
    vi.stubEnv("GOOGLE_AI_API_KEY", "");
    expect((await post(good)).status).toBe(503);
  });
});

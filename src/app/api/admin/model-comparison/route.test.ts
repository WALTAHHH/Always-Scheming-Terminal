import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";

const m = vi.hoisted(() => ({ admin: true, run: vi.fn() }));
vi.mock("@/lib/admin-auth", () => ({
  requireAdmin: async () => (m.admin ? { userId: "admin" } : NextResponse.json({ error: "Forbidden" }, { status: 403 })),
}));
vi.mock("@/lib/supabase", () => ({ createServerClient: () => ({}) }));
vi.mock("@/lib/custom-tags", () => ({ getActiveTaxonomy: async () => ({ themes: {}, categories: {} }) }));
vi.mock("@/lib/model-comparison", async (original) => ({
  ...(await original<typeof import("@/lib/model-comparison")>()),
  runModelComparison: m.run,
}));

import { POST } from "./route";

const good = { task: "scores", model: "gemini-3.5-flash-lite", before: "2026-12-24T00:00:00Z" };
const post = (body: unknown) =>
  POST(new NextRequest("http://x/api/admin/model-comparison", { method: "POST", body: JSON.stringify(body) }));

describe("POST /api/admin/model-comparison", () => {
  beforeEach(() => {
    m.admin = true;
    m.run.mockReset().mockResolvedValue({ rows: [] });
    vi.stubEnv("GOOGLE_AI_API_KEY", "key");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("refuses non-admins before calling Gemini", async () => {
    m.admin = false;
    expect((await post(good)).status).toBe(403);
    expect(m.run).not.toHaveBeenCalled();
  });

  it.each([
    [{ ...good, task: "write" }],
    [{ ...good, model: "../other" }],
    [{ ...good, thinking: "high" }],
    [{ ...good, before: "soon" }],
    [{ ...good, before: "2999-01-01" }],
    [{ ...good, before: undefined }],
    [null],
  ])("refuses bad input %#", async (body) => {
    expect((await post(body)).status).toBe(400);
    expect(m.run).not.toHaveBeenCalled();
  });

  it("runs the chosen model with minimal thinking by default", async () => {
    expect((await post(good)).status).toBe(200);
    expect(m.run.mock.calls[0][1]).toMatchObject({
      task: "scores", model: "gemini-3.5-flash-lite", thinking: "minimal", before: "2026-12-24T00:00:00.000Z", apiKey: "key",
    });
  });
});

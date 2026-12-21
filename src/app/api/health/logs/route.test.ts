import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest, NextResponse } from "next/server";

const mocks = vi.hoisted(() => ({ requireAdmin: vi.fn(), createClient: vi.fn() }));

vi.mock("@/lib/admin-auth", () => ({ requireAdmin: () => mocks.requireAdmin() }));
vi.mock("@supabase/supabase-js", () => ({ createClient: (...a: unknown[]) => mocks.createClient(...a) }));

import { GET } from "./route";

const req = () => new NextRequest("https://example.test/api/health/logs");

function logsClient(rows: unknown[]) {
  const builder: Record<string, unknown> = {};
  for (const op of ["select", "gte", "order", "limit", "eq"]) builder[op] = () => builder;
  builder.then = (resolve: (v: unknown) => void) => resolve({ data: rows, error: null });
  return { from: () => builder };
}

beforeEach(() => {
  mocks.requireAdmin.mockReset();
  mocks.createClient.mockReset();
});

describe("/api/health/logs", () => {
  it("a signed-out caller gets 401 and no database read", async () => {
    mocks.requireAdmin.mockResolvedValue(NextResponse.json({ error: "Unauthorized" }, { status: 401 }));
    const res = await GET(req());
    expect(res.status).toBe(401);
    expect(mocks.createClient).not.toHaveBeenCalled();
  });

  it("a signed-in non-admin gets 403 and no database read", async () => {
    mocks.requireAdmin.mockResolvedValue(NextResponse.json({ error: "Forbidden" }, { status: 403 }));
    const res = await GET(req());
    expect(res.status).toBe(403);
    expect(mocks.createClient).not.toHaveBeenCalled();
  });

  it("an admin gets the logs", async () => {
    mocks.requireAdmin.mockResolvedValue({ userId: "admin" });
    mocks.createClient.mockReturnValue(logsClient([{ id: "l1" }]));
    const res = await GET(req());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ logs: [{ id: "l1" }] });
  });
});

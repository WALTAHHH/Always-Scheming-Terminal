import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest, NextResponse } from "next/server";

const mocks = vi.hoisted(() => ({ admin: true, queried: 0 }));

vi.mock("@/lib/admin-auth", () => ({
  requireAdmin: vi.fn(async () =>
    mocks.admin ? { userId: "u" } : NextResponse.json({ error: "Forbidden" }, { status: 403 })
  ),
}));
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    from: () => {
      mocks.queried++;
      const q: Record<string, unknown> = {};
      for (const op of ["select", "gte", "order", "limit", "eq"]) q[op] = () => q;
      q.then = (resolve: (v: unknown) => void) => resolve({ data: [{ id: "l1" }], error: null });
      return q;
    },
  }),
}));

import { GET } from "./route";

const get = () => GET(new NextRequest("http://x/api/health/logs"));

describe("GET /api/health/logs", () => {
  beforeEach(() => {
    mocks.admin = true;
    mocks.queried = 0;
  });

  it("refuses anyone who is not an admin, before reading the logs", async () => {
    mocks.admin = false;
    const res = await get();
    expect(res.status).toBe(403);
    expect(mocks.queried).toBe(0);
  });

  it("returns the logs to an admin", async () => {
    const res = await get();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ logs: [{ id: "l1" }] });
  });
});

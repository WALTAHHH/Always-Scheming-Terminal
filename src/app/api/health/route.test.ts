import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextResponse } from "next/server";

const mocks = vi.hoisted(() => ({ admin: false }));

vi.mock("@/lib/admin-auth", () => ({
  requireAdmin: vi.fn(async () =>
    mocks.admin ? { userId: "u" } : NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  ),
}));

const sources = [
  { id: "s1", name: "Feed A", active: true, last_fetched_at: new Date().toISOString(), last_error: "HTTP 500 from feed", consecutive_errors: 2, last_success_at: null },
  { id: "s2", name: "Feed B", active: true, last_fetched_at: new Date().toISOString(), last_error: null, consecutive_errors: 0, last_success_at: null },
  // Made for stories added by link: never fetched, so it must not count as dead.
  { id: "s3", name: "By link", feed_url: "manual:e.com", active: true, last_fetched_at: null, last_error: null, consecutive_errors: 0, last_success_at: null },
];

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    from: (table: string) => {
      const q: Record<string, unknown> = {};
      for (const op of ["select", "eq", "gte", "order", "limit"]) q[op] = () => q;
      q.single = async () => ({ data: { started_at: "2026-12-21T08:00:00Z" }, error: null });
      q.then = (resolve: (v: unknown) => void) =>
        resolve(table === "sources" ? { data: sources, error: null } : { data: [], error: null });
      return q;
    },
  }),
}));

import { GET } from "./route";

describe("GET /api/health", () => {
  beforeEach(() => {
    mocks.admin = false;
  });

  it("gives anyone only the overall status and last run", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ status: "degraded", lastRun: "2026-12-21T08:00:00Z" });
    expect(JSON.stringify(body)).not.toContain("Feed A");
  });

  it("gives an admin the source details and error text", async () => {
    mocks.admin = true;
    const body = await (await GET()).json();
    expect(body.status).toBe("degraded");
    expect(body.errors.details).toEqual([{ name: "Feed A", consecutive_errors: 2, last_error: "HTTP 500 from feed" }]);
    expect(body.sources.total).toBe(2);
    expect(body.deadSources).toEqual([]);
  });
});

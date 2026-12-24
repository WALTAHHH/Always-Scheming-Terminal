import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "fs";
import { NextRequest, NextResponse } from "next/server";

const m = vi.hoisted(() => ({
  admin: true,
  calls: [] as unknown[][],
  result: { data: [] as unknown, error: null as unknown },
  checkAll: vi.fn(),
  checkCompany: vi.fn(),
}));
vi.mock("@/lib/admin-auth", () => ({
  requireAdmin: async () => (m.admin ? { userId: "a" } : NextResponse.json({ error: "Forbidden" }, { status: 403 })),
}));
vi.mock("@/lib/earnings-check", () => ({ checkAll: m.checkAll, checkCompany: m.checkCompany }));
vi.mock("@/lib/supabase", () => ({
  createServerClient: () => {
    const q: object = new Proxy({}, {
      get: (_, name: string) =>
        name === "then" ? (ok: (v: unknown) => void) => ok(m.result) : (...args: unknown[]) => { m.calls.push([name, ...args]); return q; },
    });
    return q;
  },
}));

import { GET, POST } from "./route";

const url = "http://x/api/admin/check-earnings";
const cron = (secret?: string) => new NextRequest(url, secret ? { headers: { Authorization: `Bearer ${secret}` } } : {});
const post = (body: unknown) => new NextRequest(url, { method: "POST", body: JSON.stringify(body) });

beforeEach(() => {
  vi.stubEnv("CRON_SECRET", "s3cret");
  vi.stubEnv("GOOGLE_AI_API_KEY", "k");
  m.admin = true;
  m.calls = [];
  m.result = { data: [], error: null };
  m.checkAll.mockReset().mockResolvedValue([{ ticker: "U", status: "nothing new" }, { ticker: "RBLX", status: "failed", error: "SEC 503" }]);
  m.checkCompany.mockReset().mockResolvedValue({ ticker: "U", status: "drafted" });
  for (const k of ["log", "error"] as const) vi.spyOn(console, k).mockImplementation(() => {});
});
afterEach(() => vi.unstubAllEnvs());

describe("daily check", () => {
  it("is scheduled", () => {
    const { crons } = JSON.parse(readFileSync("vercel.json", "utf-8"));
    expect(crons).toContainEqual({ path: "/api/admin/check-earnings", schedule: "30 8 * * *" });
  });

  it("needs the cron secret, even from an admin", async () => {
    for (const r of [cron(), cron("wrong!")]) expect((await GET(r)).status).toBe(401);
    expect(m.checkAll).not.toHaveBeenCalled();
    expect((await GET(cron("s3cret"))).status).toBe(200);
  });

  it("stops before spending when the table is missing", async () => {
    m.result = { data: null, error: { code: "PGRST205", message: "" } };
    const res = await GET(cron("s3cret"));
    expect(res.status).toBe(503);
    expect((await res.json()).error).toContain("041");
    expect(m.checkAll).not.toHaveBeenCalled();
  });

  it("answers with an error status only when every company failed", async () => {
    m.checkAll.mockResolvedValue([{ ticker: "U", status: "failed", error: "SEC 503" }]);
    expect((await GET(cron("s3cret"))).status).toBe(502);
  });

  it("knows a comparison by date or by quarter, and one saved by another run", async () => {
    await GET(cron("s3cret"));
    const deps = m.checkAll.mock.calls[0][1];
    const later = { date: "2026-11-05", period: "Q3 2026" };
    const has = (row: object) => { m.result = { data: [row], error: null }; return deps.hasComparison("U", later); };
    expect(await has({ later_date: "2026-11-05", later_period: "3Q" })).toBe(true);
    expect(await has({ later_date: "2026-11-04", later_period: "Q3 2026" })).toBe(true);
    expect(await has({ later_date: "2026-08-06", later_period: "Q2 2026" })).toBe(false);
    m.result = { data: null, error: { code: "23505", message: "" } };
    expect(await deps.save({})).toBe(false);
    m.result = { data: null, error: { code: "XX", message: "secret detail" } };
    await expect(deps.save({})).rejects.toThrow("The database refused that");
  });
});

describe("one company on demand", () => {
  it("is for admins and covered companies only", async () => {
    m.admin = false;
    expect((await POST(post({ ticker: "U" }))).status).toBe(403);
    m.admin = true;
    expect((await POST(post({ ticker: "NOPE" }))).status).toBe(400);
    expect(m.checkCompany).not.toHaveBeenCalled();
  });

  it("takes the latest report whatever its age", async () => {
    const res = await POST(post({ ticker: "U" }));
    expect(await res.json()).toEqual({ outcome: { ticker: "U", status: "drafted" } });
    expect(m.checkCompany.mock.calls[0][0].ticker).toBe("U");
    expect(m.checkCompany.mock.calls[0][1]).toBe("");
  });
});

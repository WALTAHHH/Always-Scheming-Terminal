import { describe, it, expect, vi, beforeEach, afterAll } from "vitest";
import { readFileSync } from "fs";
import { join } from "path";
import { NextRequest, NextResponse } from "next/server";

const SECRET = "test-secret-0123456789";

const mocks = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  sweep: vi.fn(),
  inserts: [] as unknown[],
  insertError: null as { message: string } | null,
}));

vi.mock("@/lib/admin-auth", () => ({ requireAdmin: () => mocks.requireAdmin() }));
vi.mock("@/lib/ai-tagging", () => ({
  sweepUntaggedItems: (...args: unknown[]) => mocks.sweep(...args),
}));
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    from: (table: string) => ({
      insert: (row: unknown) => {
        mocks.inserts.push({ table, row });
        return Promise.resolve({ error: mocks.insertError });
      },
    }),
  }),
}));

import { GET, POST } from "./route";
import { SWEEP_MAX_ITEMS, SWEEP_BUDGET_MS, sweepLogLines } from "@/lib/untagged-sweep";

const req = (method: string, headers: Record<string, string> = {}) =>
  new NextRequest("https://example.test/api/admin/sweep-untagged", { method, headers });
const withSecret = { authorization: `Bearer ${SECRET}` };

const sweepResult = { untagged: 351, attempted: 351, nowTagged: 300, noTagsFound: 40, failed: 11, errors: ["HTTP 429"] };

const prevSecret = process.env.CRON_SECRET;
beforeEach(() => {
  process.env.CRON_SECRET = SECRET;
  mocks.requireAdmin.mockReset();
  mocks.sweep.mockReset();
  mocks.inserts.length = 0;
  mocks.insertError = null;
  mocks.requireAdmin.mockResolvedValue(NextResponse.json({ error: "Unauthorized" }, { status: 401 }));
  mocks.sweep.mockResolvedValue(sweepResult);
});
afterAll(() => {
  process.env.CRON_SECRET = prevSecret;
});

describe("/api/admin/sweep-untagged auth", () => {
  it("GET without the secret is rejected and does no work", async () => {
    const res = await GET(req("GET", { "x-vercel-cron": "1" }));
    expect(res.status).toBe(401);
    expect(mocks.sweep).not.toHaveBeenCalled();
    expect(mocks.inserts).toHaveLength(0);
  });

  it("GET never falls back to an admin session", async () => {
    mocks.requireAdmin.mockResolvedValue({ userId: "admin" });
    const res = await GET(req("GET"));
    expect(res.status).toBe(401);
    expect(mocks.requireAdmin).not.toHaveBeenCalled();
    expect(mocks.sweep).not.toHaveBeenCalled();
  });

  it("POST without the secret goes through the admin gate", async () => {
    const res = await POST(req("POST"));
    expect(res.status).toBe(401);
    expect(mocks.requireAdmin).toHaveBeenCalledTimes(1);
    expect(mocks.sweep).not.toHaveBeenCalled();
  });

  it("POST with an admin session runs the sweep", async () => {
    mocks.requireAdmin.mockResolvedValue({ userId: "admin" });
    const res = await POST(req("POST"));
    expect(res.status).toBe(200);
    expect(mocks.sweep).toHaveBeenCalledTimes(1);
  });

  it("fails closed when CRON_SECRET is unset", async () => {
    delete process.env.CRON_SECRET;
    const res = await GET(req("GET", { authorization: "Bearer undefined" }));
    expect(res.status).toBe(401);
    expect(mocks.sweep).not.toHaveBeenCalled();
  });
});

describe("/api/admin/sweep-untagged run", () => {
  it("sweeps up to 400 items within 240 s and logs the counts", async () => {
    const before = Date.now();
    const res = await GET(req("GET", withSecret));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, summary: sweepResult, logged: true });

    const opts = mocks.sweep.mock.calls[0][1] as { max: number; deadline: number; concurrency: number };
    expect(opts.max).toBe(SWEEP_MAX_ITEMS);
    expect(SWEEP_MAX_ITEMS).toBe(400);
    expect(opts.concurrency).toBe(8);
    expect(opts.deadline).toBeGreaterThanOrEqual(before + SWEEP_BUDGET_MS);
    expect(opts.deadline).toBeLessThanOrEqual(Date.now() + SWEEP_BUDGET_MS);

    expect(mocks.inserts).toHaveLength(1);
    expect(mocks.inserts[0]).toMatchObject({
      table: "ingestion_logs",
      row: {
        source_id: null,
        fetched: 351,
        inserted: 300,
        success: true,
        errors: [
          "Untagged sweep: 351 untagged, 351 retried, 300 now tagged, 40 no tag found, 11 failed",
          "HTTP 429",
        ],
      },
    });
  });

  it("logs a failed run and answers 500", async () => {
    mocks.sweep.mockRejectedValue(new Error("untagged lookup failed: timeout"));
    const res = await GET(req("GET", withSecret));
    expect(res.status).toBe(500);
    expect(mocks.inserts[0]).toMatchObject({
      table: "ingestion_logs",
      row: { source_id: null, success: false, errors: ["Untagged sweep failed: untagged lookup failed: timeout"] },
    });
  });

  it("reports logged: false when the log insert is rejected", async () => {
    mocks.insertError = { message: "permission denied" };
    const res = await GET(req("GET", withSecret));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, logged: false });
  });

  it("sweepLogLines gives only the counts line when there are no errors", () => {
    expect(sweepLogLines({ ...sweepResult, errors: [] })).toEqual([
      "Untagged sweep: 351 untagged, 351 retried, 300 now tagged, 40 no tag found, 11 failed",
    ]);
  });
});

describe("schedule", () => {
  it("vercel.json runs the sweep daily at 08:30 UTC, after ingest and signal extraction", () => {
    const config = JSON.parse(readFileSync(join(process.cwd(), "vercel.json"), "utf8")) as {
      crons: { path: string; schedule: string }[];
    };
    expect(config.crons).toContainEqual({ path: "/api/admin/sweep-untagged", schedule: "30 8 * * *" });
  });
});

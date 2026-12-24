import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "fs";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("@/lib/market-caps", () => ({ refreshMarketCaps: m.refresh }));
vi.mock("@/lib/supabase", () => ({ createServerClient: () => ({}) }));

import { GET } from "./route";

const path = "/api/admin/refresh-market-caps";
const cron = (secret?: string) =>
  new NextRequest(`http://x${path}`, secret ? { headers: { Authorization: `Bearer ${secret}` } } : {});

beforeEach(() => {
  vi.stubEnv("CRON_SECRET", "s3cret");
  m.refresh.mockReset().mockResolvedValue({ updated: 48, skipped: ["Atari"] });
  for (const k of ["log", "error"] as const) vi.spyOn(console, k).mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("market cap refresh", () => {
  it("is scheduled before signal extraction", () => {
    const { crons } = JSON.parse(readFileSync("vercel.json", "utf-8"));
    expect(crons).toContainEqual({ path, schedule: "10 8 * * *" });
  });

  it("needs the cron secret", async () => {
    for (const r of [cron(), cron("wrong!")]) expect((await GET(r)).status).toBe(401);
    expect(m.refresh).not.toHaveBeenCalled();
    expect((await GET(cron("s3cret"))).status).toBe(200);
  });

  it("marks the run as failed when nothing was updated or it threw", async () => {
    m.refresh.mockResolvedValueOnce({ updated: 0, skipped: ["Atari"] });
    expect((await GET(cron("s3cret"))).status).toBe(502);
    m.refresh.mockRejectedValueOnce(new Error("secret detail"));
    const res = await GET(cron("s3cret"));
    expect(res.status).toBe(502);
    expect(JSON.stringify(await res.json())).not.toContain("secret detail");
  });
});

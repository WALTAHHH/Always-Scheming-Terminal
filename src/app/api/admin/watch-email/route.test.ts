import { NextRequest, NextResponse } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ requireAdmin: vi.fn(), loadWatchReport: vi.fn(), sendEmail: vi.fn(), listUsers: vi.fn(), getUserById: vi.fn(), role: vi.fn() }));
vi.mock("@/lib/admin-auth", () => ({ requireAdmin: m.requireAdmin }));
vi.mock("@/lib/company-watch", () => ({ loadWatchReport: m.loadWatchReport }));
vi.mock("@/lib/email", async (original) => ({ ...(await original<object>()), sendEmail: m.sendEmail }));
vi.mock("@/lib/supabase", () => ({
  createServerClient: () => ({
    auth: { admin: { listUsers: m.listUsers, getUserById: m.getUserById } },
    from: () => ({ select: () => ({ eq: (_: string, id: string) => ({ maybeSingle: async () => m.role(id) }) }) }),
  }),
}));

import { GET, POST } from "./route";

const change = (seriousSince: string | null) => ({
  id: "c", kind: "regulatory", title: "FTC sues Roblox", why: null, url: "https://e.com/c", source: "Src",
  date: "2026-12-23T10:00:00Z", reports: 1, via: null, seriousSince,
});
const report = (seriousSince: string | null = "2026-12-24T08:20:00Z", over: object = {}) => ({
  since: "", until: "", lastChecked: "2026-12-24T08:09:00Z", stale: false, sources: { total: 1, failing: 0 }, quiet: [],
  changed: [{ id: "r", name: "Roblox", ticker: "RBLX", stories: [], changes: [change(seriousSince)] }], ...over,
});
const cron = (secret = "s3cret") => GET(new NextRequest("https://ast.test/api/admin/watch-email", { headers: { authorization: `Bearer ${secret}` } }));

let admin = 0;
beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse("2026-12-24T13:20:00Z"), toFake: ["Date"] });
  vi.stubEnv("CRON_SECRET", "s3cret");
  vi.stubEnv("WATCH_EMAIL_TO", "Me@example.com");
  vi.spyOn(console, "error").mockImplementation(() => {});
  m.listUsers.mockResolvedValue({ data: { users: [{ id: "tester", email: "tester@example.com" }, { id: "me", email: "me@example.com" }] }, error: null });
  m.role.mockReturnValue({ data: { role: "admin" }, error: null });
  m.loadWatchReport.mockResolvedValue(report());
  m.sendEmail.mockResolvedValue({ ok: true });
  m.requireAdmin.mockResolvedValue({ userId: `admin-${++admin}` });
  m.getUserById.mockResolvedValue({ data: { user: { email: "admin@example.com" } }, error: null });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.restoreAllMocks(); vi.resetAllMocks(); });

describe("GET, the daily run", () => {
  it("refuses a caller without the cron secret", async () => {
    expect((await cron("wrong")).status).toBe(401);
    expect(m.sendEmail).not.toHaveBeenCalled();
  });

  it("does nothing until an address is set", async () => {
    vi.stubEnv("WATCH_EMAIL_TO", " ");
    expect(await (await cron()).json()).toEqual({ sent: false, reason: "off" });
    expect(m.listUsers).not.toHaveBeenCalled();
    expect(m.sendEmail).not.toHaveBeenCalled();
  });

  it("sends last night's serious news once, only to that address, from that account's list", async () => {
    expect(await (await cron()).json()).toEqual({ sent: true, events: 1 });
    expect(m.loadWatchReport).toHaveBeenCalledWith(expect.anything(), "me", 7, Date.now());
    expect(m.sendEmail).toHaveBeenCalledTimes(1);
    expect(m.sendEmail.mock.calls[0][0]).toMatchObject({ to: "me@example.com", subject: "FTC sues Roblox", idempotencyKey: "watch-me-2026-12-24T13:00:00.000Z" });
  });

  it.each([null, "2026-12-23T08:20:00Z"])("sends nothing when no serious news is new (%s)", async (seriousSince) => {
    m.loadWatchReport.mockResolvedValue(report(seriousSince));
    expect(await (await cron()).json()).toEqual({ sent: false, reason: "nothing serious" });
    expect(m.sendEmail).not.toHaveBeenCalled();
  });

  it("fails, and sends nothing, when the news was not collected", async () => {
    m.loadWatchReport.mockResolvedValue(report(undefined, { stale: true }));
    expect((await cron()).status).toBe(500);
    expect(m.sendEmail).not.toHaveBeenCalled();
  });

  it("fails, and sends nothing, when the address is not an admin's", async () => {
    m.role.mockReturnValue({ data: { role: "user" }, error: null });
    expect((await cron()).status).toBe(500);
    m.listUsers.mockResolvedValue({ data: { users: [] }, error: null });
    expect((await cron()).status).toBe(500);
    expect(m.sendEmail).not.toHaveBeenCalled();
  });

  it("reports a refused send as a failed run", async () => {
    m.sendEmail.mockResolvedValue({ ok: false });
    expect((await cron()).status).toBe(502);
  });
});

describe("POST, a test", () => {
  it.each([401, 403])("refuses a caller who gets %i", async (status) => {
    m.requireAdmin.mockResolvedValue(NextResponse.json({}, { status }));
    expect((await POST()).status).toBe(status);
    expect(m.sendEmail).not.toHaveBeenCalled();
  });

  it("goes to the admin who asked, marked as a test, even in a mild week", async () => {
    m.loadWatchReport.mockResolvedValue(report(null));
    expect(await (await POST()).json()).toEqual({ sent: true });
    expect(m.sendEmail.mock.calls[0][0]).toMatchObject({ to: "admin@example.com", subject: "[TEST] FTC sues Roblox" });
  });

  it("says when there is nothing to show", async () => {
    m.loadWatchReport.mockResolvedValue(report(null, { changed: [] }));
    expect(await (await POST()).json()).toEqual({ sent: false, reason: "nothing" });
  });

  it("stops after 5 in an hour", async () => {
    for (let i = 0; i < 5; i++) expect((await POST()).status).toBe(200);
    expect((await POST()).status).toBe(429);
    expect(m.sendEmail).toHaveBeenCalledTimes(5);
  });
});

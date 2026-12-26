import { readFileSync } from "fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("./supabase", () => ({ createServerClient: () => ({ rpc: m.rpc }) }));

import { RECENT_DAYS } from "./api-keys-shared";
import { SELF_SERVE_RATE_LIMIT_RPM } from "./api-keys";
import { FREE_LIMITS_ON, PLAN_LIMITS } from "./plan-limits";
import { BRIEFS_PER_DAY, VISITOR_REQUESTS_PER_MINUTE, countBrief, countKeyRequest, recentStart } from "./api-limits";

beforeEach(() => {
  m.rpc.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("api limits", () => {
  it("keeps limiting, in memory, when the database cannot count", async () => {
    m.rpc.mockResolvedValue({ data: null, error: { message: "function not found" } });
    const results = [];
    for (let i = 0; i < 4; i++) results.push((await countKeyRequest("fallback", 3)).ok);
    expect(results).toEqual([true, true, true, false]);
  });

  it("counts briefs by account across its keys, and by key when there is no account", async () => {
    m.rpc.mockResolvedValue({ data: [{ allowed: true, reset_at: "2026-12-22T00:00:00Z" }], error: null });
    const user = "11111111-1111-1111-1111-111111111111";
    await countBrief({ keyId: "a", owner: `user:${user}`, limits: PLAN_LIMITS.pro });
    await countBrief({ keyId: "b", owner: `user:${user}`, limits: PLAN_LIMITS.api });
    await countBrief({ keyId: "c", owner: "admin made", limits: PLAN_LIMITS.pro });
    expect(m.rpc.mock.calls.map((c) => c[1].p_bucket)).toEqual([`brief:${user}`, `brief:${user}`, "brief:c"]);
    expect(m.rpc.mock.calls[0][1]).toMatchObject({ p_window_seconds: 86400, p_limit: BRIEFS_PER_DAY });
    expect(m.rpc.mock.calls[1][1].p_limit).toBe(PLAN_LIMITS.api.briefsPerDay);
  });

  it("holds the Free plan to what the plans page promises", () => {
    expect(PLAN_LIMITS.free).toEqual({ requestsPerMinute: 20, requestsPerDay: 100, briefsPerDay: 3, recentOnly: true, savedFilters: false });
  });

  it("starts at the cutoff unless the caller asks for a later date", () => {
    const now = new Date("2026-12-21T12:00:00Z");
    for (const asked of [null, undefined, "", "nonsense", "2020-01-01"]) {
      expect(recentStart(asked, now)).toBe("2026-12-14T12:00:00.000Z");
    }
    expect(recentStart("2026-12-20", now)).toBe("2026-12-20T00:00:00.000Z");
    // Postgres reads this one as 2026 BC, so the text itself must not reach it.
    expect(recentStart("Dec 20 2026 (BC)", now)).toMatch(/^2026-12-\d\dT[\d:.]+Z$/);
  });

  it("is described with the same numbers in llms.txt and the OpenAPI spec", () => {
    for (const file of ["public/llms.txt", "public/api/v1/openapi.json"]) {
      const text = readFileSync(file, "utf-8");
      expect(text).toContain(`${SELF_SERVE_RATE_LIMIT_RPM} requests a minute per key and ${BRIEFS_PER_DAY} briefs a day per account`);
      expect(text).toContain(`${VISITOR_REQUESTS_PER_MINUTE} requests a minute`);
      expect(text).toContain(`last ${RECENT_DAYS} days`);
      const { free, api } = PLAN_LIMITS;
      expect(FREE_LIMITS_ON).toBe(true);
      expect(text).toContain(`On the Free plan: ${free.requestsPerMinute} requests a minute per key, ${free.requestsPerDay} requests a day and ${free.briefsPerDay} briefs a day per account`);
      expect(text).toContain(`On API: ${api.requestsPerMinute} requests a minute and ${api.briefsPerDay} briefs a day`);
    }
  });
});

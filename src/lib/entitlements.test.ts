import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ user: null as string | null, profile: { data: null as unknown, error: null as unknown }, eq: vi.fn(), from: vi.fn(), select: vi.fn(), getUserById: vi.fn() }));
const sw = vi.hoisted(() => ({ on: false }));
vi.mock("@/lib/current-user", () => ({ currentUserId: async () => m.user }));
vi.mock("@/lib/supabase", () => ({
  createServerClient: () => ({
    auth: { admin: { getUserById: m.getUserById } },
    from: (t: string) => ({ select: (c: string) => ({ eq: (...a: unknown[]) => { m.from(t); m.select(c); m.eq(...a); return { maybeSingle: async () => m.profile }; } }) }),
  }),
}));
vi.mock("./plan-limits", async (original) => ({
  ...(await original<typeof import("./plan-limits")>()),
  get FREE_LIMITS_ON() { return sw.on; },
}));
import { accountLimits, readerHasPro } from "./entitlements";
import { PLAN_LIMITS } from "./plan-limits";

beforeEach(() => { m.user = "u1"; m.eq.mockReset(); m.getUserById.mockReset(); });
const as = (role: string | null, subscription_tier: string | null) => { m.profile = { data: { role, subscription_tier }, error: null }; };

it("gives Pro to the pro and api tiers and to admins only", async () => {
  for (const [role, tier, pro] of [
    ["user", "pro", true], ["user", "api", true], ["admin", "free", true],
    ["user", "free", false], ["user", "Pro ", false], [null, null, false],
  ] as const) {
    as(role, tier);
    expect(await readerHasPro(), `${role} ${tier}`).toBe(pro);
  }
  expect(m.from).toHaveBeenCalledWith("profiles");
  expect(m.select).toHaveBeenCalledWith("role, subscription_tier");
  expect(m.eq).toHaveBeenCalledWith("id", "u1");
});

it("gives nothing to a signed-out reader or one without a profile", async () => {
  m.profile = { data: null, error: null };
  expect(await readerHasPro()).toBe(false);
  as("admin", "pro");
  m.user = null;
  m.eq.mockReset();
  expect(await readerHasPro()).toBe(false);
  expect(m.eq).not.toHaveBeenCalled();
});

it("throws instead of guessing when the profile can't be read", async () => {
  m.profile = { data: null, error: { message: "down" } };
  await expect(readerHasPro()).rejects.toThrow("down");
});

describe("accountLimits", () => {
  beforeEach(() => { sw.on = false; });

  it("follows the plan, with admins on Pro at least", async () => {
    sw.on = true;
    for (const [role, tier, plan] of [
      ["user", "free", "free"], ["user", "pro", "pro"], ["user", "api", "api"],
      ["admin", "free", "pro"], ["admin", "api", "api"], [null, null, "free"], ["user", "gold", "free"],
    ] as const) {
      as(role, tier);
      expect(await accountLimits("u1"), `${role} ${tier}`).toEqual(PLAN_LIMITS[plan]);
    }
  });

  it("leaves Free accounts on Pro's limits until the switch is on", async () => {
    as("user", "free");
    expect(await accountLimits("u1")).toEqual(PLAN_LIMITS.pro);
  });

  it("gives an account that was deleted no limits, so its keys stop", async () => {
    m.profile = { data: null, error: null };
    for (const answer of [
      { data: { user: null }, error: { status: 404, code: "user_not_found", message: "User not found" } },
      { data: { user: null }, error: null },
    ]) {
      m.getUserById.mockResolvedValue(answer);
      expect(await accountLimits("u1")).toBeNull();
    }
    expect(m.getUserById).toHaveBeenCalledWith("u1");
  });

  it("keeps an account without a profile, and one sign-in can't look up", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    m.profile = { data: null, error: null };
    m.getUserById.mockResolvedValue({ data: { user: { id: "u1" } }, error: null });
    expect(await accountLimits("u1")).toEqual(PLAN_LIMITS.pro);
    m.getUserById.mockResolvedValue({ data: { user: null }, error: { status: 500, message: "down" } });
    expect(await accountLimits("u1")).toEqual(PLAN_LIMITS.pro);
    m.getUserById.mockRejectedValue(new Error("network"));
    expect(await accountLimits("u1")).toEqual(PLAN_LIMITS.pro);
  });

  it("asks sign-in only when the profile is missing", async () => {
    as("user", "free");
    await accountLimits("u1");
    m.profile = { data: null, error: { message: "down" } };
    vi.spyOn(console, "error").mockImplementation(() => {});
    await accountLimits("u1");
    expect(m.getUserById).not.toHaveBeenCalled();
  });

  it("uses Pro's limits when the plan can't be read", async () => {
    sw.on = true;
    vi.spyOn(console, "error").mockImplementation(() => {});
    m.profile = { data: null, error: { message: "down" } };
    expect(await accountLimits("u1")).toEqual(PLAN_LIMITS.pro);
  });
});

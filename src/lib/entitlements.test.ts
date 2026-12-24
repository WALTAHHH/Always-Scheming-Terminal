import { beforeEach, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ user: null as string | null, profile: { data: null as unknown, error: null as unknown }, eq: vi.fn(), from: vi.fn(), select: vi.fn() }));
vi.mock("@/lib/current-user", () => ({ currentUserId: async () => m.user }));
vi.mock("@/lib/supabase", () => ({
  createServerClient: () => ({
    from: (t: string) => ({ select: (c: string) => ({ eq: (...a: unknown[]) => { m.from(t); m.select(c); m.eq(...a); return { maybeSingle: async () => m.profile }; } }) }),
  }),
}));
import { readerHasPro } from "./entitlements";

beforeEach(() => { m.user = "u1"; m.eq.mockReset(); });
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

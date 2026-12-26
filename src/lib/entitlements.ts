/**
 * Which plan an account is on, and what it gets (decisions 031 and 049). Server only.
 *
 * Read from the profile with the service role on every call: people cannot
 * change their own role or tier (migration 042), and nothing the browser sends
 * is trusted beyond the verified session.
 */
import { currentUserId } from "@/lib/current-user";
import { FREE_LIMITS_ON, PLAN_LIMITS, type PlanId, type PlanLimits } from "@/lib/plan-limits";
import { createServerClient } from "@/lib/supabase";

type PlanProfile = { role: string | null; subscription_tier: string | null } | null;

async function readProfile(userId: string): Promise<PlanProfile> {
  const { data, error } = await createServerClient()
    .from("profiles")
    .select("role, subscription_tier")
    .eq("id", userId)
    .maybeSingle();
  if (error) throw new Error(`profile: ${error.message}`);
  return data;
}

function planOf(profile: PlanProfile): PlanId {
  const tier = profile?.subscription_tier;
  if (tier === "api" || tier === "pro") return tier;
  return profile?.role === "admin" ? "pro" : "free";
}

/** The account's plan. Admins have at least Pro. Throws when the profile can't be read. */
export async function accountPlan(userId: string): Promise<PlanId> {
  return planOf(await readProfile(userId));
}

/** True only when sign-in says there is no such user. Throws when it can't say. */
async function accountIsGone(userId: string): Promise<boolean> {
  const { data, error } = await createServerClient().auth.admin.getUserById(userId);
  if (error?.code === "user_not_found" || error?.status === 404) return true;
  if (error) throw new Error(`account: ${error.message}`);
  return !data.user;
}

/** Does the signed-in reader have Pro? Admins do. Throws when the profile can't be read. */
export async function readerHasPro(): Promise<boolean> {
  const userId = await currentUserId();
  return userId !== null && (await accountPlan(userId)) !== "free";
}

/**
 * What an account's keys and connected apps may do, or null when the account
 * no longer exists (decision 053). When the plan can't be read they get Pro's
 * limits, so a database fault never cuts off someone who pays and never
 * removes the limits either.
 */
export async function accountLimits(userId: string): Promise<PlanLimits | null> {
  try {
    const profile = await readProfile(userId);
    // A missing profile alone is not proof: accounts older than profiles may have none.
    if (!profile && (await accountIsGone(userId))) return null;
    const plan = planOf(profile);
    return PLAN_LIMITS[plan === "free" && !FREE_LIMITS_ON ? "pro" : plan];
  } catch (e) {
    console.error("[entitlements] using Pro's limits:", e instanceof Error ? e.message : e);
    return PLAN_LIMITS.pro;
  }
}

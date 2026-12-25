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

/** The account's plan. Admins have at least Pro. Throws when the profile can't be read. */
export async function accountPlan(userId: string): Promise<PlanId> {
  const { data, error } = await createServerClient()
    .from("profiles")
    .select("role, subscription_tier")
    .eq("id", userId)
    .maybeSingle();
  if (error) throw new Error(`profile: ${error.message}`);
  const tier = data?.subscription_tier;
  if (tier === "api" || tier === "pro") return tier;
  return data?.role === "admin" ? "pro" : "free";
}

/** Does the signed-in reader have Pro? Admins do. Throws when the profile can't be read. */
export async function readerHasPro(): Promise<boolean> {
  const userId = await currentUserId();
  return userId !== null && (await accountPlan(userId)) !== "free";
}

/**
 * What an account's keys and connected apps may do. When the plan can't be
 * read they get Pro's limits, so a database fault never cuts off someone who
 * pays and never removes the limits either.
 */
export async function accountLimits(userId: string): Promise<PlanLimits> {
  try {
    const plan = await accountPlan(userId);
    return PLAN_LIMITS[plan === "free" && !FREE_LIMITS_ON ? "pro" : plan];
  } catch (e) {
    console.error("[entitlements] using Pro's limits:", e instanceof Error ? e.message : e);
    return PLAN_LIMITS.pro;
  }
}

/**
 * Who gets what Pro includes (decision 031). Server only.
 *
 * Read from the profile with the service role on every call: people cannot
 * change their own role or tier (migration 042), and nothing the browser sends
 * is trusted beyond the verified session.
 */
import { currentUserId } from "@/lib/current-user";
import { createServerClient } from "@/lib/supabase";

const PRO_TIERS = new Set(["pro", "api"]);

/** Does the signed-in reader have Pro? Admins do. Throws when the profile can't be read. */
export async function readerHasPro(): Promise<boolean> {
  const userId = await currentUserId();
  if (!userId) return false;
  const { data, error } = await createServerClient()
    .from("profiles")
    .select("role, subscription_tier")
    .eq("id", userId)
    .maybeSingle();
  if (error) throw new Error(`profile: ${error.message}`);
  return data?.role === "admin" || PRO_TIERS.has(data?.subscription_tier ?? "");
}

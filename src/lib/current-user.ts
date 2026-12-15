import { createAuthServerClient } from "@/lib/supabase-server";

/** The signed-in user's id, verified with Supabase Auth (getUser, not the cookie alone). */
export async function currentUserId(): Promise<string | null> {
  const supabase = await createAuthServerClient();
  const { data, error } = await supabase.auth.getUser();
  if (error || !data?.user) return null;
  return data.user.id;
}

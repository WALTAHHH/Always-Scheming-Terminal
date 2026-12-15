import { createAuthServerClient } from "@/lib/supabase-server";

export interface CurrentUser {
  id: string;
  email: string | null;
}

/** The signed-in user, verified with Supabase Auth (getUser, not the cookie alone). */
export async function currentUser(): Promise<CurrentUser | null> {
  const supabase = await createAuthServerClient();
  const { data, error } = await supabase.auth.getUser();
  if (error || !data?.user) return null;
  return { id: data.user.id, email: data.user.email ?? null };
}

export async function currentUserId(): Promise<string | null> {
  return (await currentUser())?.id ?? null;
}

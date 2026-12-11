// M9 / issue #106: prefill the API-access request email from the signed-in
// Supabase session so the user doesn't retype it. Kept in a sibling module
// rather than page.tsx because a Next App Router page may not carry arbitrary
// named exports (see src/app/profile/load-state.tsx for the same pattern) and
// because Vitest's node environment has no DOM, so the seeding logic must be
// independently unit-testable rather than only observable through an effect.
import { createAuthBrowserClient } from "@/lib/supabase";

type AuthBrowserClient = ReturnType<typeof createAuthBrowserClient>;

/**
 * Merge a session email into the current request-email field value.
 *
 * - A non-empty current value (the user already typed something) always wins,
 *   so a late-arriving session never clobbers an in-progress edit.
 * - Otherwise a logged-in session seeds the field with its email.
 * - A logged-out user (`null`/empty/blank session email) yields `""`, leaving
 *   the static `your@email.com` placeholder visible.
 */
export function prefillRequestEmail(
  current: string,
  sessionEmail: string | null | undefined
): string {
  if (current.trim()) return current;
  return sessionEmail?.trim() || "";
}

/**
 * Read the signed-in user's email from the auth browser client, or `null` when
 * there is no session (logged out) — or when the client throws (e.g. missing
 * env config), so the field simply stays empty.
 */
export async function readSessionEmail(
  supabase: AuthBrowserClient
): Promise<string | null> {
  try {
    const { data } = await supabase.auth.getSession();
    return data?.session?.user?.email ?? null;
  } catch {
    return null;
  }
}

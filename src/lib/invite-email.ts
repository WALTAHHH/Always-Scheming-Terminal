import type { SupabaseClient } from "@supabase/supabase-js";
import { SET_PASSWORD_PATH } from "@/lib/auth-link";

const SITE = "https://terminal.always-scheming.com";

export type AccessEmailResult =
  | { sent: "invite" }
  | { sent: "password_link" }
  | { sent: null; error: string };

/** Supabase refuses to invite an address that already has an auth account. */
export function isAlreadyRegistered(error: { message?: string; code?: string } | null | undefined): boolean {
  if (!error) return false;
  return error.code === "email_exists" || /already been registered/i.test(error.message ?? "");
}

/**
 * Email an allowlisted address a way in.
 *
 * A new address gets the invite email. An address that already has an account
 * (invited before, removed from the allowlist and added back, or invited and
 * already activated) cannot be invited again, so it gets a password-reset
 * email instead. Both links land on `/auth/set-password`, which signs the
 * person in and asks for a password.
 *
 * `client` must be a service-role client using the implicit flow (the
 * supabase-js default): its reset link then carries tokens the set-password
 * page reads, and does not depend on a PKCE verifier in the admin's browser.
 */
export async function sendAccessEmail(client: SupabaseClient, email: string): Promise<AccessEmailResult> {
  const { error: inviteError } = await client.auth.admin.inviteUserByEmail(email, {
    redirectTo: `${SITE}/auth/login`,
  });
  if (!inviteError) return { sent: "invite" };
  if (!isAlreadyRegistered(inviteError)) return { sent: null, error: inviteError.message };

  const { error: resetError } = await client.auth.resetPasswordForEmail(email, {
    redirectTo: `${SITE}${SET_PASSWORD_PATH}`,
  });
  if (resetError) return { sent: null, error: resetError.message };
  return { sent: "password_link" };
}

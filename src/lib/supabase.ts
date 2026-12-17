import { createClient } from "@supabase/supabase-js";
import { createBrowserClient as createBrowserClientSSR } from "@supabase/ssr";
import type { Database } from "./database.types";

// Client-side Supabase client (uses anon key, respects RLS)
export function createBrowserClient() {
  return createClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
  );
}

// Server-side Supabase client (uses service role key, bypasses RLS)
export function createServerClient() {
  return createClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } }
  );
}

// SSR-compatible browser client for auth (with cookie handling)
export function createAuthBrowserClient() {
  return createBrowserClientSSR<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
  );
}

/**
 * Browser client used only to ask Supabase for a password-reset email.
 *
 * It uses the implicit flow, so the email link comes back with sign-in tokens
 * in the URL hash, which `/auth/set-password` reads in any browser. The PKCE
 * client above would make a `?code=` link that only works in the browser
 * holding its code-verifier cookie: opening the email on a phone, in a mail
 * app's built-in browser, or after the cookie was cleared showed
 * "expired or already used". It never stores a session.
 */
export function createEmailLinkClient() {
  return createClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      auth: {
        flowType: "implicit",
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    }
  );
}

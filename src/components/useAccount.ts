"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";

import { markAdmin } from "@/lib/analytics";
import { createAuthBrowserClient } from "@/lib/supabase";

/** Who is signed in, for the avatar menu. Used by every page header. */
export function useAccount() {
  const router = useRouter();
  const supabase = useMemo(() => createAuthBrowserClient(), []);
  const [email, setEmail] = useState<string | null>(null);
  const [displayName, setDisplayName] = useState<string | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  // False until the first session check, so a signed-in reader never sees a
  // flash of the signed-out controls ("Sign in").
  const [sessionChecked, setSessionChecked] = useState(false);

  useEffect(() => {
    const getUser = async () => {
      const { data: { session } } = await supabase.auth.getSession();
      setEmail(session?.user?.email || null);

      if (session) {
        try {
          const prefsRes = await fetch("/api/user/preferences");
          if (prefsRes.ok) {
            const data = await prefsRes.json();
            const admin = data.profile?.role === "admin";
            setIsAdmin(admin);
            markAdmin(admin);
            setDisplayName(data.profile?.display_name || null);
          }
        } catch {}
      }
    };
    getUser()
      .catch(() => {})
      .finally(() => setSessionChecked(true));
  }, [supabase]);

  const signOut = async () => {
    await supabase.auth.signOut();
    router.push("/auth/login");
    router.refresh();
  };

  const initials = (displayName || email || "??").substring(0, 2).toUpperCase();

  return { email, displayName, isAdmin, sessionChecked, initials, signOut };
}

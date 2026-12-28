"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";

import { markAdmin } from "@/lib/analytics";
import { avatarIconFromStored, type AvatarIconId } from "@/lib/avatar-icons";
import { createAuthBrowserClient } from "@/lib/supabase";

const AVATAR_CHANGED = "ast-avatar-changed";

/** Tell the header on this page that the avatar was saved, so it changes without a reload. */
export function announceAvatar(icon: AvatarIconId | null) {
  window.dispatchEvent(new CustomEvent(AVATAR_CHANGED, { detail: icon }));
}

/** Who is signed in, for the avatar menu. Used by every page header. */
export function useAccount() {
  const router = useRouter();
  const supabase = useMemo(() => createAuthBrowserClient(), []);
  const [email, setEmail] = useState<string | null>(null);
  const [displayName, setDisplayName] = useState<string | null>(null);
  const [avatarIcon, setAvatarIcon] = useState<AvatarIconId | null>(null);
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
            setAvatarIcon(avatarIconFromStored(data.profile?.avatar_url));
          }
        } catch {}
      }
    };
    getUser()
      .catch(() => {})
      .finally(() => setSessionChecked(true));
  }, [supabase]);

  useEffect(() => {
    const onChange = (e: Event) => setAvatarIcon((e as CustomEvent<AvatarIconId | null>).detail);
    window.addEventListener(AVATAR_CHANGED, onChange);
    return () => window.removeEventListener(AVATAR_CHANGED, onChange);
  }, []);

  const signOut = async () => {
    await supabase.auth.signOut();
    router.push("/auth/login");
    router.refresh();
  };

  const initials = (displayName || email || "??").substring(0, 2).toUpperCase();

  return { email, displayName, isAdmin, sessionChecked, initials, avatarIcon, signOut };
}

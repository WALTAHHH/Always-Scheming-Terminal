"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";

import { markAdmin } from "@/lib/analytics";
import { avatarIconFromStored, isAvatarIconId, type AvatarIconId } from "@/lib/avatar-icons";
import { createAuthBrowserClient } from "@/lib/supabase";

/** The part of the profile the avatar is drawn from. */
interface AccountProfile {
  displayName: string | null;
  avatarIcon: AvatarIconId | null;
}

const PROFILE_CHANGED = "ast-account-profile-changed";
// The last profile this browser loaded, with its owner's id, so the avatar is
// right from the first paint instead of showing initials until the answer comes.
const STORAGE_KEY = "ast-account-profile";

function readStored(userId: string): AccountProfile | null {
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null");
    if (!userId || stored?.userId !== userId) return null;
    return {
      displayName: typeof stored.displayName === "string" ? stored.displayName : null,
      avatarIcon: isAvatarIconId(stored.avatarIcon) ? stored.avatarIcon : null,
    };
  } catch {
    return null;
  }
}

function store(userId: string, profile: AccountProfile) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ userId, ...profile }));
  } catch {}
}

/** Drop this browser's copy of the profile. Every sign-out calls it. */
export function forgetStoredProfile() {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {}
}

/** Tell the header on this page that the name or avatar was saved, so it changes without a reload. */
export function announceProfile(change: Partial<AccountProfile>) {
  window.dispatchEvent(new CustomEvent(PROFILE_CHANGED, { detail: change }));
}

/** Who is signed in, for the avatar menu. Used by every page header. */
export function useAccount() {
  const router = useRouter();
  const supabase = useMemo(() => createAuthBrowserClient(), []);
  const [email, setEmail] = useState<string | null>(null);
  // Null until it is known, from this browser's copy or from the server.
  const [profile, setProfile] = useState<AccountProfile | null>(null);
  const userId = useRef("");
  // Saved on this page. Wins over a profile answer that was already on its way.
  const saved = useRef<Partial<AccountProfile>>({});
  const [isAdmin, setIsAdmin] = useState(false);
  // False until the first session check, so a signed-in reader never sees a
  // flash of the signed-out controls ("Sign in").
  const [sessionChecked, setSessionChecked] = useState(false);

  useEffect(() => {
    const getUser = async () => {
      const { data: { session } } = await supabase.auth.getSession();
      setEmail(session?.user?.email || null);
      if (session) {
        userId.current = session.user.id ?? "";
        setProfile(readStored(userId.current));
      }

      if (session) {
        try {
          const prefsRes = await fetch("/api/user/preferences");
          if (prefsRes.ok) {
            const data = await prefsRes.json();
            const admin = data.profile?.role === "admin";
            setIsAdmin(admin);
            markAdmin(admin);
            const loaded = {
              displayName: data.profile?.display_name || null,
              avatarIcon: avatarIconFromStored(data.profile?.avatar_url),
              ...saved.current,
            };
            setProfile(loaded);
            store(userId.current, loaded);
          }
        } catch {}
        // No answer and no copy: fall back to the email's initials.
        setProfile((p) => p ?? { displayName: null, avatarIcon: null, ...saved.current });
      }
    };
    getUser()
      .catch(() => {})
      .finally(() => setSessionChecked(true));
  }, [supabase]);

  useEffect(() => {
    const onChange = (e: Event) => {
      saved.current = { ...saved.current, ...(e as CustomEvent<Partial<AccountProfile>>).detail };
      setProfile((p) => p && { ...p, ...saved.current });
      const stored = readStored(userId.current);
      if (stored) store(userId.current, { ...stored, ...saved.current });
    };
    window.addEventListener(PROFILE_CHANGED, onChange);
    return () => window.removeEventListener(PROFILE_CHANGED, onChange);
  }, []);

  const signOut = async () => {
    await supabase.auth.signOut();
    forgetStoredProfile();
    router.push("/auth/login");
    router.refresh();
  };

  const displayName = profile?.displayName ?? null;
  const avatarIcon = profile?.avatarIcon ?? null;
  // Empty while the profile is unknown: a blank circle, never the wrong avatar.
  const initials = profile ? (displayName || email || "??").substring(0, 2).toUpperCase() : "";

  return { email, displayName, isAdmin, sessionChecked, initials, avatarIcon, signOut };
}

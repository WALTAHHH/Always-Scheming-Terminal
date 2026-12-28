"use client";

import Link from "next/link";

import { AccountMenu } from "./AccountMenu";
import { ThemeToggle } from "./Header";
import { useAccount } from "./useAccount";

/**
 * The right-hand side of the slim page headers (API explorer, plans,
 * developers, admin): the same avatar menu as the main header. Signed-out
 * visitors, who can open /developers, get the theme switch and a sign-in link.
 */
export function HeaderAccount() {
  const { email, displayName, isAdmin, sessionChecked, initials, avatarIcon, signOut } = useAccount();

  if (email) {
    return (
      <AccountMenu
        initials={initials}
        avatarIcon={avatarIcon}
        displayName={displayName}
        email={email}
        isAdmin={isAdmin}
        onSignOut={signOut}
      />
    );
  }
  // Same height as the avatar, so the header does not move when it appears.
  if (!sessionChecked) return <span className="h-7 w-7" aria-hidden="true" />;
  return (
    <div className="flex items-center gap-3 sm:gap-4">
      <ThemeToggle />
      <Link
        href="/auth/login"
        className="whitespace-nowrap text-xs text-ast-muted transition-colors hover:text-ast-accent"
      >
        Sign in
      </Link>
    </div>
  );
}

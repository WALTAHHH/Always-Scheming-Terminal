"use client";

/**
 * R5 — `AccountCard` (spec §7 R5, IA §2 "Account (footer)").
 *
 * The /profile sign-out. R5 made it a neutral, tokenised secondary button:
 * signing out is not destructive, so it no longer wears the red-600 "danger"
 * treatment (spec §7 R5, P3). Deliberately no Danger zone — §8 forbids adding
 * one with nothing in it. The sign-out handler (Supabase `signOut` + redirect)
 * stays in the page and arrives as a prop.
 */

import ProfileCard from "./ProfileCard";

export interface AccountCardProps {
  /** Fired when the user clicks Sign Out. */
  onSignOut: () => void;
}

export default function AccountCard({ onSignOut }: AccountCardProps) {
  return (
    <ProfileCard title="Account">
      <button
        onClick={onSignOut}
        className="px-4 py-2 border border-ast-border rounded text-ast-text font-medium hover:border-ast-accent hover:text-ast-accent transition-colors"
      >
        Sign Out
      </button>
    </ProfileCard>
  );
}

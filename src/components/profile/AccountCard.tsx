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
import { BTN_SECONDARY } from "./styles";

export interface AccountCardProps {
  /** Fired when the user clicks Sign Out. */
  onSignOut: () => void;
  /** The signed-in email, shown beside the button. */
  email?: string;
}

export default function AccountCard({ onSignOut, email }: AccountCardProps) {
  return (
    <ProfileCard title="Account">
      <div className="flex flex-wrap items-center justify-between gap-4">
        {email ? (
          <span className="min-w-0 truncate text-xs text-ast-muted">
            Signed in as <span className="text-ast-text">{email}</span>
          </span>
        ) : (
          <span />
        )}
        <button type="button" onClick={onSignOut} className={BTN_SECONDARY}>
          Sign out
        </button>
      </div>
    </ProfileCard>
  );
}

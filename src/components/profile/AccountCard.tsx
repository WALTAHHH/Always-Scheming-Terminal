"use client";

/**
 * E4 — `AccountCard` (spec §7 E4, IA §2 "Plan & Access").
 *
 * The /profile "Account" section: sign out. Deliberately no Danger zone — §8
 * forbids adding one with nothing in it.
 *
 * Pure presentational extraction of the markup that used to live inline in
 * `app/profile/page.tsx` — no behaviour change. The sign-out handler (Supabase
 * `signOut` + redirect) stays in the page and arrives as a prop; R5 owns the
 * neutral-token restyle.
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
        className="px-4 py-2 bg-red-600 text-white rounded font-medium hover:bg-red-700"
      >
        Sign Out
      </button>
    </ProfileCard>
  );
}
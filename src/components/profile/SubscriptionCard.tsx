"use client";

/**
 * E4 — `SubscriptionCard` (spec §7 E4, IA §2 "Plan & Access").
 *
 * The /profile "Subscription" stub: current plan, the (disabled) Upgrade CTA,
 * the Pro feature list and the API Explorer link.
 *
 * Pure presentational extraction of the markup that used to live inline in
 * `app/profile/page.tsx` — no behaviour change. The dimmed look is preserved
 * via `ProfileCard`'s `className` escape hatch; R5 owns the redesign that
 * removes the dim + disabled CTA.
 */

import Link from "next/link";
import ProfileCard from "./ProfileCard";

export interface SubscriptionCardProps {
  /** `profile.subscription_tier`; falls back to "free" when unset. */
  tier?: string | null;
}

export default function SubscriptionCard({ tier }: SubscriptionCardProps) {
  return (
    <ProfileCard
      className="opacity-60"
      title={
        <>
          {"Subscription "}
          <span className="text-xs text-ast-pink ml-2">Coming soon</span>
        </>
      }
    >
      <div className="flex items-center justify-between mb-4">
        <div>
          <div className="text-sm text-ast-text font-medium">Current Plan</div>
          <div className="text-xs text-ast-muted">{tier || "free"}</div>
        </div>
        <button
          disabled
          className="px-4 py-2 bg-ast-border text-ast-muted rounded font-medium cursor-not-allowed"
        >
          Upgrade to Pro
        </button>
      </div>

      <div className="text-xs text-ast-muted">
        Pro features: API access, priority support, custom feeds
      </div>
      <div className="mt-3">
        <Link
          href="/api-explorer"
          className="text-ast-accent hover:text-ast-accent/80 text-sm underline"
        >
          Open API Explorer →
        </Link>
      </div>
    </ProfileCard>
  );
}
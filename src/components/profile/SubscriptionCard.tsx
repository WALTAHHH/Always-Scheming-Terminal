"use client";

/**
 * R5 — `SubscriptionCard` (spec §7 R5, IA §2 "Plan & Access").
 *
 * The /profile "Plan" card: the current plan name and the API Explorer link.
 *
 * R5 removed the `opacity-60` dim (the working "Open API Explorer" link was
 * being greyed out — a contrast fail on a live control, spec P2-3), the
 * disabled "Upgrade to Pro" button and the unbuilt-feature Pro marketing copy
 * ("Pro features: API access, priority support, custom feeds"), per §7 R5 and
 * §8 ("don't add a Pro upgrade CTA with no backend"). The "Coming soon" badge
 * and its pink accent went with the CTA, since neither had a referent left.
 * Re-add Pro CTA when monetization is enabled. Until then "See plans" goes to
 * /pricing, which takes no payment (decision 026).
 */

import Link from "next/link";
import ProfileCard from "./ProfileCard";

export interface SubscriptionCardProps {
  /** `profile.subscription_tier`; falls back to "free" when unset. */
  tier?: string | null;
}

export default function SubscriptionCard({ tier }: SubscriptionCardProps) {
  return (
    <ProfileCard title="Plan">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-2">
          <span className="text-[10px] font-mono uppercase tracking-wider text-ast-muted">Current plan</span>
          <span className="px-1.5 py-0.5 rounded-full border border-ast-accent/40 text-[10px] uppercase tracking-wider text-ast-accent">
            {tier || "free"}
          </span>
        </div>
        <div className="flex flex-wrap gap-x-5 gap-y-2">
          <Link
            href="/pricing"
            className="text-xs font-mono uppercase tracking-wider text-ast-accent underline underline-offset-2 hover:text-ast-accent/80"
          >
            See plans →
          </Link>
          <Link
            href="/api-explorer"
            className="text-xs font-mono uppercase tracking-wider text-ast-accent underline underline-offset-2 hover:text-ast-accent/80"
          >
            Open API Explorer →
          </Link>
        </div>
      </div>
    </ProfileCard>
  );
}

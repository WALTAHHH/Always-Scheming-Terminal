"use client";

/**
 * E1 — `ProfileCard` (spec §7, IA §2).
 *
 * The shared card shell for every /profile section: the surface/border/radius
 * chrome plus the section heading, so all cards look identical and the page
 * stops repeating the same `<section>` recipe inline.
 *
 * Presentational only — it owns no state and no handlers. Callers pass the
 * heading and the card body as children. `className` is an escape hatch for the
 * rare card that needs an extra class (e.g. the dimmed Subscription stub).
 */

import type { ReactNode } from "react";

export interface ProfileCardProps {
  /** Section heading. A node so a card can append an inline badge (e.g. "Coming soon"). */
  title: ReactNode;
  /** Card body. */
  children: ReactNode;
  /** Extra classes appended to the `<section>` (e.g. `opacity-60`). */
  className?: string;
}

export default function ProfileCard({
  title,
  children,
  className,
}: ProfileCardProps) {
  return (
    <section
      className={`bg-ast-surface border border-ast-border rounded-lg p-5${
        className ? ` ${className}` : ""
      }`}
    >
      <div className="-mx-5 -mt-5 mb-4 px-5 py-3 border-b border-ast-border">
        <h2 className="text-xs font-mono font-semibold uppercase tracking-wider text-ast-accent">
          {title}
        </h2>
      </div>
      {children}
    </section>
  );
}

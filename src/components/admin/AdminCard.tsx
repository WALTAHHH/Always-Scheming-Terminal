"use client";

/**
 * Card shell for /admin sections: the same header recipe as the profile cards
 * (small uppercase accent title over a rule), with a slot on the right of the
 * header for a count or an action.
 */

import type { ReactNode } from "react";

export interface AdminCardProps {
  title: ReactNode;
  /** Shown on the right of the header row, e.g. a count or a button. */
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}

export default function AdminCard({ title, action, children, className }: AdminCardProps) {
  return (
    <section className={`bg-ast-surface border border-ast-border rounded-lg p-5${className ? ` ${className}` : ""}`}>
      <div className="-mx-5 -mt-5 mb-4 px-5 py-3 border-b border-ast-border flex items-center justify-between gap-3">
        <h3 className="text-xs font-mono font-semibold uppercase tracking-wider text-ast-accent">{title}</h3>
        {action ? <div className="shrink-0">{action}</div> : null}
      </div>
      {children}
    </section>
  );
}

/** A labelled number, as used across the Pipeline cards. */
export function Stat({
  label,
  value,
  tone = "text-ast-text",
  sub,
}: {
  label: ReactNode;
  value: ReactNode;
  tone?: string;
  sub?: ReactNode;
}) {
  return (
    <div>
      <div className="text-[10px] font-mono uppercase tracking-wider text-ast-muted mb-1">{label}</div>
      <div className={`text-2xl font-semibold tabular-nums ${tone}`}>{value}</div>
      {sub ? <div className="text-[11px] text-ast-muted mt-0.5">{sub}</div> : null}
    </div>
  );
}

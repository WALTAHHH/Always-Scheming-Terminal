"use client";

/**
 * "What changed" block in the company drawer: this quarter's shareholder letter
 * or earnings release against last quarter's. Three changes show on wider
 * screens and one on phones. On wide screens each is one row: what changed,
 * then the two quarters. It sits below the news: it is deeper reading.
 * Readers without Pro get one change and a count of the rest (decision 031).
 */

import Link from "next/link";
import { useState, type ReactNode } from "react";
import InterestButton from "@/app/pricing/InterestButton";
import type { EarningsComparison, EarningsDocument, LockedChanges } from "@/lib/earnings-changes";

const SHOWN_WIDE = 3;
const SHOWN_PHONE = 1;

function formatDate(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

function DocumentLink({ doc }: { doc: EarningsDocument }) {
  return (
    <a
      href={doc.url}
      target="_blank"
      rel="noopener noreferrer"
      className="underline decoration-ast-border underline-offset-2 hover:text-ast-accent"
    >
      {doc.period}, {formatDate(doc.date)}
    </a>
  );
}

/** "2 bigger decline, 1 new" */
function describeKinds(kinds: LockedChanges["kinds"]): string {
  return kinds.map(({ kind, count }) => `${count} ${kind.toLowerCase()}`).join(", ");
}

export default function EarningsChanges({
  comparison,
  locked = null,
  note = null,
  preview = false,
}: {
  comparison: EarningsComparison;
  locked?: LockedChanges | null;
  /** A line under the heading, such as the admin's view switch. */
  note?: ReactNode;
  /** An admin looking at the free view: "Get Pro" must not send a real request. */
  preview?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const { document, previous, current, changes } = comparison;
  const hiddenOnPhone = changes.length - SHOWN_PHONE;
  const hiddenOnWide = changes.length - SHOWN_WIDE;

  const visibility = (i: number) => {
    if (expanded || i < SHOWN_PHONE) return "lg:grid";
    return i < SHOWN_WIDE ? "hidden sm:block lg:grid" : "hidden";
  };

  return (
    <section className="px-5 py-5 border-t border-ast-border lg:col-span-2" data-testid="drawer-earnings-changes">
      <h3 className="flex items-center gap-2 text-xs text-ast-accent uppercase font-semibold">
        {document === "shareholder letter" ? "Letter" : "Earnings release"} changes
        <span className="rounded border border-ast-gold/60 px-1.5 py-0.5 text-[10px] leading-none text-ast-gold">Pro</span>
      </h3>
      <p className="text-xs text-ast-muted mt-1 mb-3">
        <DocumentLink doc={current} /> compared with <DocumentLink doc={previous} />
      </p>
      {note}
      <ul className="divide-y divide-ast-border">
        {changes.map((c, i) => (
          <li key={c.title} className={`py-3 first:pt-0 lg:grid-cols-3 lg:gap-x-8 ${visibility(i)}`}>
            <div>
              <div className={`text-[11px] uppercase ${c.kind === "Dropped" ? "text-ast-gold" : "text-ast-muted"}`}>{c.kind}</div>
              <div className="text-sm text-ast-text font-medium">{c.title}</div>
            </div>
            <dl className="mt-1.5 grid sm:grid-cols-2 gap-x-6 gap-y-1.5 text-xs leading-relaxed lg:col-span-2 lg:mt-0 lg:gap-x-8">
              <div>
                <dt className="text-ast-muted">{previous.period}</dt>
                <dd className="text-ast-muted">{c.before}</dd>
              </div>
              <div>
                <dt className="text-ast-muted">{current.period}</dt>
                <dd className="text-ast-text">{c.after}</dd>
              </div>
            </dl>
          </li>
        ))}
      </ul>
      {!expanded && hiddenOnPhone > 0 && (
        <button
          type="button"
          onClick={() => setExpanded(true)}
          className={`text-xs text-ast-accent hover:underline mt-1 ${hiddenOnWide > 0 ? "" : "sm:hidden"}`}
        >
          <span className="sm:hidden">Show {hiddenOnPhone} more</span>
          {hiddenOnWide > 0 && <span className="hidden sm:inline">Show {hiddenOnWide} more</span>}
        </button>
      )}
      {locked && (
        <div className="mt-1 rounded border border-ast-border bg-ast-surface/40 p-3" data-testid="earnings-locked">
          <p className="text-sm text-ast-text">
            {locked.count} more {locked.count === 1 ? "change" : "changes"} in this {document === "shareholder letter" ? "letter" : "release"}
          </p>
          <p className="mt-1 text-xs text-ast-muted">{describeKinds(locked.kinds)}.</p>
          <p className="mt-1 text-xs text-ast-muted">
            See every change with Pro, $29 a month.{" "}
            <Link href="/pricing" className="text-ast-accent hover:underline">
              See plans
            </Link>
          </p>
          <fieldset disabled={preview} className="-mt-2 max-w-60">
            <InterestButton plan="Pro" label="Get Pro" billing="monthly" primary from="AST company page" />
          </fieldset>
        </div>
      )}
    </section>
  );
}

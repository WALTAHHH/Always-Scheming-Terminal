"use client";

import { useState } from "react";
import InterestButton from "./InterestButton";
import type { Plan } from "./plans";

const FOCUS = "focus:outline-none focus-visible:ring-2 focus-visible:ring-ast-accent focus-visible:ring-offset-2 focus-visible:ring-offset-ast-bg";

/** `plans` comes from the server page: importing it here would put the API limit code in the browser bundle. */
export default function PlanCards({ plans }: { plans: Plan[] }) {
  const [yearly, setYearly] = useState(false);
  return (
    <div className="space-y-6">
      <div role="group" aria-label="Billing period" className="inline-flex rounded border border-ast-border p-1 text-xs">
        {[false, true].map((y) => (
          <button
            key={String(y)}
            type="button"
            aria-pressed={yearly === y}
            onClick={() => setYearly(y)}
            className={`min-h-10 rounded px-4 transition-colors ${FOCUS} ${
              yearly === y ? "bg-ast-surface font-semibold text-ast-text" : "text-ast-muted hover:text-ast-text"
            }`}
          >
            {y ? "Yearly, 2 months free" : "Monthly"}
          </button>
        ))}
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        {plans.map((p) => {
          const main = p.id === "pro";
          return (
            <section
              key={p.id}
              aria-labelledby={`plan-${p.id}`}
              className={`flex flex-col rounded-lg border bg-ast-surface p-5 ${main ? "order-first border-ast-accent md:order-none" : "border-ast-border"}`}
            >
              <h2 id={`plan-${p.id}`} className="text-base font-semibold text-ast-text">{p.name}</h2>
              <p className="mt-1 text-sm text-ast-muted">{p.pitch}</p>
              <p className="mt-5 flex items-baseline gap-2">
                <span className="text-3xl font-semibold tracking-tight text-ast-text">
                  ${(yearly ? p.yearly : p.monthly).toLocaleString("en-US")}
                </span>
                <span className="text-xs text-ast-muted">{p.monthly === 0 ? "forever" : yearly ? "a year" : "a month"}</span>
              </p>
              {p.cta ? (
                <InterestButton plan={p.name} label={p.cta} billing={yearly ? "yearly" : "monthly"} primary={main} />
              ) : (
                <p className="mt-5 flex min-h-11 items-center justify-center text-sm text-ast-muted">Included with your account</p>
              )}
              <ul className="mt-5 space-y-2.5 text-sm leading-snug text-ast-text">
                {p.features.map((f) => (
                  <li key={f} className="flex gap-2.5">
                    <svg aria-hidden="true" viewBox="0 0 16 16" className="mt-0.5 h-4 w-4 flex-none text-ast-accent" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M3 8.5l3.2 3.2L13 5" />
                    </svg>
                    {f}
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
    </div>
  );
}

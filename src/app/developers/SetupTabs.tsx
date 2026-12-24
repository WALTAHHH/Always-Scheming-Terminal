"use client";

import { useRef, useState, type KeyboardEvent } from "react";
import CodeBlock from "./CodeBlock";
import type { Snippet } from "./content";

/**
 * One tab per client. Every panel is in the page's HTML and the inactive ones
 * are only hidden, so a reader that takes the source still gets all of them.
 */
export default function SetupTabs({ label, items }: { label: string; items: Snippet[] }) {
  const [active, setActive] = useState(0);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);

  function onKeyDown(e: KeyboardEvent) {
    const last = items.length - 1;
    const next = {
      ArrowRight: active === last ? 0 : active + 1,
      ArrowLeft: active === 0 ? last : active - 1,
      Home: 0,
      End: last,
    }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    setActive(next);
    tabs.current[next]?.focus();
  }

  return (
    <div className="space-y-4">
      <div role="tablist" aria-label={label} onKeyDown={onKeyDown} className="flex border-b border-ast-border">
        {items.map((s, i) => (
          <button
            key={s.id}
            ref={(el) => {
              tabs.current[i] = el;
            }}
            type="button"
            role="tab"
            id={`${s.id}-tab`}
            aria-controls={`${s.id}-panel`}
            aria-selected={i === active}
            tabIndex={i === active ? 0 : -1}
            onClick={() => setActive(i)}
            className={`-mb-px min-h-10 border-b-2 px-3 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ast-accent ${
              i === active
                ? "border-ast-accent text-ast-text"
                : "border-transparent text-ast-muted hover:text-ast-text"
            }`}
          >
            {s.label}
          </button>
        ))}
      </div>
      {items.map((s, i) => (
        <div
          key={s.id}
          role="tabpanel"
          id={`${s.id}-panel`}
          aria-labelledby={`${s.id}-tab`}
          hidden={i !== active}
          className="space-y-2"
        >
          <CodeBlock label={s.label} code={s.code} />
          {s.note && <p className="text-xs leading-relaxed text-ast-muted">{s.note}</p>}
        </div>
      ))}
    </div>
  );
}

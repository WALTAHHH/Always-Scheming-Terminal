"use client";

import { useEffect, useState } from "react";
import { BTN_SECONDARY } from "@/components/ui/styles";

/** A labelled snippet that scrolls sideways, takes keyboard focus and copies in one press. */
export default function CodeBlock({ label, code, copyable = true }: { label: string; code: string; copyable?: boolean }) {
  const [status, setStatus] = useState<"idle" | "copied" | "failed">("idle");

  useEffect(() => {
    if (status === "idle") return;
    const timer = setTimeout(() => setStatus("idle"), 2500);
    return () => clearTimeout(timer);
  }, [status]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(code);
      setStatus("copied");
    } catch {
      setStatus("failed");
    }
  }

  return (
    <div className="rounded border border-ast-border bg-ast-surface">
      <div className="flex min-h-10 items-center justify-between gap-3 border-b border-ast-border px-3 py-1.5">
        <span className="text-xs text-ast-muted">{label}</span>
        {copyable && (
          <button type="button" onClick={copy} aria-label={`Copy: ${label}`} className={BTN_SECONDARY}>
            {status === "copied" ? "Copied" : "Copy"}
          </button>
        )}
      </div>
      <pre
        tabIndex={0}
        role="region"
        aria-label={`Code: ${label}`}
        className="overflow-x-auto px-3 py-3 text-xs leading-relaxed text-ast-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ast-accent"
      >
        <code>{code}</code>
      </pre>
      <span role="status" className={status === "failed" ? "block px-3 pb-3 text-xs text-ast-muted" : "sr-only"}>
        {status === "copied" && "Copied"}
        {status === "failed" && "Could not copy. Select the text instead."}
      </span>
    </div>
  );
}

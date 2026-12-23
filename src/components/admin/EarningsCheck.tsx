"use client";

/** Drafts a company's latest report on demand. The daily check does the same for new ones. */

import { useState } from "react";
import type { CheckOutcome } from "@/lib/earnings-check";

function describe(o: CheckOutcome): string {
  if (o.status === "drafted") return `Drafted ${o.ticker} ${o.period}: ${o.changes} changes. Pick what to publish below.`;
  if (o.status === "already drafted") return `${o.ticker} ${o.period} already has a comparison below.`;
  if (o.status === "waiting") return "The SEC was slow and time ran out. Try again.";
  return `No report found for ${o.ticker}.`;
}

export default function EarningsCheck({ tickers, onDrafted }: { tickers: readonly string[]; onDrafted: () => void }) {
  const [ticker, setTicker] = useState(tickers[0]);
  const [running, setRunning] = useState(false);
  const [message, setMessage] = useState<{ text: string; failed: boolean } | null>(null);

  async function run() {
    setRunning(true);
    setMessage(null);
    try {
      const res = await fetch("/api/admin/check-earnings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ticker }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || data.outcome?.error || `Server error ${res.status}`);
      setMessage({ text: describe(data.outcome), failed: false });
      if (data.outcome.status === "drafted") onDrafted();
    } catch (e: unknown) {
      setMessage({ text: e instanceof Error ? e.message : "Failed", failed: true });
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className="mb-4 pb-4 border-b border-ast-border">
      <p className="text-[11px] text-ast-muted mb-2">
        New reports from these companies are found at the SEC and drafted every day. A draft deleted within five days of its report comes back.
      </p>
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-[11px] text-ast-muted">
          Company
          <select value={ticker} onChange={(e) => setTicker(e.target.value)} className="block mt-1 bg-ast-bg border border-ast-border rounded px-2 py-1.5 text-xs text-ast-text focus:outline-none focus:border-ast-accent">
            {tickers.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
        </label>
        <button type="button" onClick={run} disabled={running} className="px-3 py-1.5 text-xs border border-ast-border rounded text-ast-text hover:border-ast-accent disabled:opacity-50">
          {running ? "Drafting, up to 5 minutes…" : "Draft its latest report now"}
        </button>
      </div>
      <p role="status" className={`text-[11px] mt-2 ${message?.failed ? "text-ast-pink" : "text-ast-mint"}`}>{message?.text}</p>
    </div>
  );
}

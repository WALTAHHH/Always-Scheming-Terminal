"use client";

/**
 * Admin earnings comparison: paste two documents, pick a model, see the changes
 * it finds, save them as a draft, then pick what to publish.
 */

import { useState } from "react";
import EarningsCheck from "@/components/admin/EarningsCheck";
import EarningsDrafts from "@/components/admin/EarningsDrafts";
import EarningsSaveDraft from "@/components/admin/EarningsSaveDraft";
import { EARNINGS_DIFF_MODELS, type EarningsDiff, type FoundChange } from "@/lib/earnings-diff";
import { FILING_COMPANIES } from "@/lib/filing-companies";

const FIELD =
  "w-full bg-ast-bg border border-ast-border rounded px-2 py-1.5 text-xs text-ast-text focus:outline-none focus:border-ast-accent";

function Change({ change, note }: { change: FoundChange; note?: string }) {
  return (
    <li className="py-2 text-xs">
      <span className="text-ast-text font-medium">{change.title}</span>{" "}
      <span className="text-ast-muted">{change.kind}</span>
      {note && <p className="text-ast-pink">{note}</p>}
      <p className="text-ast-muted mt-1">Before: {change.before}</p>
      <p className="text-ast-text">After: {change.after}</p>
    </li>
  );
}

export default function EarningsDiffPreview() {
  const [earlier, setEarlier] = useState("");
  const [later, setLater] = useState("");
  const [model, setModel] = useState<string>(EARNINGS_DIFF_MODELS[0]);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<EarningsDiff | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  // The model that made `result`; the menu can change after a run.
  const [usedModel, setUsedModel] = useState(model);

  async function run() {
    setRunning(true);
    setError(null);
    setResult(null);
    try {
      const res = await fetch("/api/admin/earnings-diff-preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ earlier, later, model }),
      });
      const data = await res.json().catch(() => ({ error: `Server error ${res.status}` }));
      if (!res.ok) throw new Error(data.error || "Failed");
      setUsedModel(model);
      setResult(data as EarningsDiff);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Failed");
    } finally {
      setRunning(false);
    }
  }

  return (
    <div>
      <EarningsCheck tickers={FILING_COMPANIES.map((c) => c.ticker)} onDrafted={() => setVersion((v) => v + 1)} />
      <p className="text-[11px] text-ast-muted mb-3">
        For any other company, paste the text of its last two earnings releases or shareholder letters. Readers see nothing until you publish.
      </p>
      <div className="grid sm:grid-cols-2 gap-3">
        <label className="text-[11px] text-ast-muted">
          Earlier document
          <textarea rows={5} value={earlier} onChange={(e) => setEarlier(e.target.value)} className={`${FIELD} mt-1`} />
        </label>
        <label className="text-[11px] text-ast-muted">
          Later document
          <textarea rows={5} value={later} onChange={(e) => setLater(e.target.value)} className={`${FIELD} mt-1`} />
        </label>
      </div>
      <div className="flex flex-wrap items-end gap-3 mt-3">
        <label className="text-[11px] text-ast-muted">
          Model
          <select value={model} onChange={(e) => setModel(e.target.value)} className={`${FIELD} mt-1`}>
            {EARNINGS_DIFF_MODELS.map((m) => (
              <option key={m}>{m}</option>
            ))}
          </select>
        </label>
        <button
          type="button"
          onClick={run}
          disabled={running || !earlier.trim() || !later.trim()}
          className="px-3 py-1.5 text-xs border border-ast-border rounded text-ast-text hover:border-ast-accent disabled:opacity-50"
        >
          {running ? "Comparing…" : "Compare"}
        </button>
      </div>
      <div role="status" className="text-[11px] mt-2 text-ast-pink">{error}</div>
      {result && (
        <div className="mt-2">
          <p className="text-[11px] text-ast-muted">
            {result.changes.length} changes passed the checks, {result.rejected.length} rejected.
            {result.tokens &&
              ` Used ${result.tokens.input.toLocaleString("en-US")} tokens in, ${result.tokens.output.toLocaleString("en-US")} out.`}
          </p>
          <ol className="divide-y divide-ast-border">
            {result.changes.map((c, i) => (
              <Change key={i} change={c} />
            ))}
            {result.rejected.map((r, i) => (
              <Change key={`r${i}`} change={r.change} note={`Rejected: ${r.reason}`} />
            ))}
          </ol>
          {result.changes.length > 0 && (
            <EarningsSaveDraft found={result.changes} model={usedModel} onSaved={() => setVersion((v) => v + 1)} />
          )}
        </div>
      )}
      <EarningsDrafts version={version} />
    </div>
  );
}

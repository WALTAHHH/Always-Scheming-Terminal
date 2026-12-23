"use client";

/** Saves a finished comparison as a draft: whose it is and which two documents. */

import { useState, type FormEvent } from "react";
import type { FoundChange } from "@/lib/earnings-diff";

const FIELD =
  "w-full bg-ast-bg border border-ast-border rounded px-2 py-1.5 text-xs text-ast-text focus:outline-none focus:border-ast-accent";
const EMPTY = { period: "", date: "", url: "" };
type Doc = typeof EMPTY;

function DocumentFields({ name, value, onChange }: { name: string; value: Doc; onChange: (doc: Doc) => void }) {
  return (
    <fieldset className="space-y-2">
      <legend className="text-[11px] text-ast-text mb-1">{name} document</legend>
      <label className="block text-[11px] text-ast-muted">
        Period
        <input required placeholder={name === "Later" ? "Q3 2026" : "Q2 2026"} maxLength={20} value={value.period} onChange={(e) => onChange({ ...value, period: e.target.value })} className={`${FIELD} mt-1`} />
      </label>
      <label className="block text-[11px] text-ast-muted">
        Date
        <input required type="date" value={value.date} onChange={(e) => onChange({ ...value, date: e.target.value })} className={`${FIELD} mt-1`} />
      </label>
      <label className="block text-[11px] text-ast-muted">
        Link
        <input required type="url" placeholder="https://" maxLength={500} value={value.url} onChange={(e) => onChange({ ...value, url: e.target.value })} className={`${FIELD} mt-1`} />
      </label>
    </fieldset>
  );
}

export default function EarningsSaveDraft({ found, model, onSaved }: { found: FoundChange[]; model: string; onSaved: () => void }) {
  const [ticker, setTicker] = useState("");
  const [document, setDocument] = useState("earnings release");
  const [earlier, setEarlier] = useState<Doc>(EMPTY);
  const [later, setLater] = useState<Doc>(EMPTY);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/earnings-comparisons", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ticker, document, earlier, later, model, found }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `Server error ${res.status}`);
      setSaved(true);
      onSaved();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed");
    } finally {
      setSaving(false);
    }
  }

  if (saved) return <p role="status" className="text-xs text-ast-mint mt-3">Saved as a draft. Pick what to publish below.</p>;

  return (
    <form onSubmit={save} className="border-t border-ast-border pt-3 mt-3">
      <div className="grid sm:grid-cols-2 gap-3">
        <label className="text-[11px] text-ast-muted">
          Ticker
          <input required maxLength={12} value={ticker} onChange={(e) => setTicker(e.target.value.toUpperCase())} className={`${FIELD} mt-1`} />
        </label>
        <label className="text-[11px] text-ast-muted">
          Document type
          <select value={document} onChange={(e) => setDocument(e.target.value)} className={`${FIELD} mt-1`}>
            <option>earnings release</option>
            <option>shareholder letter</option>
          </select>
        </label>
        <DocumentFields name="Earlier" value={earlier} onChange={setEarlier} />
        <DocumentFields name="Later" value={later} onChange={setLater} />
      </div>
      <button type="submit" disabled={saving} className="mt-3 px-3 py-1.5 text-xs border border-ast-border rounded text-ast-text hover:border-ast-accent disabled:opacity-50">
        {saving ? "Saving…" : "Save as draft"}
      </button>
      {error && <p role="alert" className="text-[11px] mt-2 text-ast-pink">{error}</p>}
    </form>
  );
}

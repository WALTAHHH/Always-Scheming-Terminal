"use client";

/**
 * Drafts waiting for a pick, and what is published. Tick the changes to keep,
 * reword them if needed, and publish. The model's own list is kept as it was.
 */

import { useCallback, useEffect, useState } from "react";
import type { AdminComparison } from "@/lib/earnings-comparisons";
import type { EarningsChange } from "@/lib/earnings-changes";

const API = "/api/admin/earnings-comparisons";
const BUTTON = "px-3 py-1.5 text-xs border border-ast-border rounded text-ast-text hover:border-ast-accent disabled:opacity-50";
const FIELD =
  "w-full bg-ast-bg border border-ast-border rounded px-2 py-1.5 text-xs text-ast-text focus:outline-none focus:border-ast-accent";

type Pick = EarningsChange & { picked: boolean; quotes: string[] };

async function send(url: string, init: RequestInit): Promise<void> {
  const res = await fetch(url, { headers: { "Content-Type": "application/json" }, ...init });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Server error ${res.status}`);
}

function Draft({ item, onChanged }: { item: AdminComparison; onChanged: () => void }) {
  const [picks, setPicks] = useState<Pick[]>(() =>
    item.found.map(({ kind, title, before, after, quote_before, quote_after }) => ({
      kind,
      title,
      before,
      after,
      picked: false,
      quotes: [quote_before, quote_after].filter((q): q is string => q !== null),
    }))
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const chosen = picks.filter((p) => p.picked);

  const edit = (i: number, over: Partial<Pick>) => setPicks((all) => all.map((p, j) => (j === i ? { ...p, ...over } : p)));
  const moveUp = (i: number) =>
    setPicks((all) => all.map((p, j) => (j === i - 1 ? all[i] : j === i ? all[i - 1] : p)));

  async function act(work: Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await work;
      onChanged();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Failed");
      setBusy(false);
    }
  }

  const publish = (changes: EarningsChange[] | null) =>
    act(send(API, { method: "PATCH", body: JSON.stringify({ id: item.id, changes }) }));

  return (
    <details className="py-3">
      <summary className="cursor-pointer text-xs text-ast-text">
        <span className="font-medium">{item.ticker}</span> {item.current.period} against {item.previous.period}{" "}
        <span className={item.changes ? "text-ast-mint" : "text-ast-muted"}>
          {item.changes ? `Published, ${item.changes.length} of ${item.found.length} changes` : `Draft, ${item.found.length} changes`}
        </span>
      </summary>
      <p className="text-[11px] text-ast-muted mt-2">
        {item.model}.{" "}
        <a href={item.current.url} target="_blank" rel="noopener noreferrer" className="underline hover:text-ast-accent">{item.current.period} document</a>
        {", "}
        <a href={item.previous.url} target="_blank" rel="noopener noreferrer" className="underline hover:text-ast-accent">{item.previous.period} document</a>
      </p>

      {item.changes ? (
        <>
          <ol className="list-decimal pl-5 mt-2 space-y-1 text-xs text-ast-text">
            {item.changes.map((c) => (
              <li key={c.title}>{c.title}</li>
            ))}
          </ol>
          <button type="button" disabled={busy} onClick={() => publish(null)} className={`${BUTTON} mt-3`}>
            Unpublish
          </button>
        </>
      ) : (
        <>
          <p className="text-[11px] text-ast-muted mt-1">Tick what readers should see. The drawer shows the first three before &quot;Show more&quot;.</p>
          <ol className="divide-y divide-ast-border mt-1">
            {picks.map((p, i) => (
              <li key={i} className="py-3">
                <div className="flex items-start gap-3">
                  <label className="flex-1 flex items-start gap-2 text-xs text-ast-text cursor-pointer">
                    <input type="checkbox" checked={p.picked} onChange={(e) => edit(i, { picked: e.target.checked })} className="mt-0.5 accent-[var(--ast-accent)]" />
                    <span>
                      {p.title} <span className="text-ast-muted">{p.kind}</span>
                    </span>
                  </label>
                  {i > 0 && (
                    <button type="button" onClick={() => moveUp(i)} aria-label={`Move up: ${p.title}`} className="text-[11px] text-ast-muted hover:text-ast-accent">
                      Move up
                    </button>
                  )}
                </div>
                {p.picked ? (
                  <div className="pl-6 mt-2 space-y-2">
                    {(["title", "before", "after"] as const).map((k) => (
                      <label key={k} className="block text-[11px] text-ast-muted capitalize">
                        {k}
                        <textarea rows={k === "title" ? 2 : 4} maxLength={k === "title" ? 120 : 400} value={p[k]} onChange={(e) => edit(i, { [k]: e.target.value })} className={`${FIELD} mt-1`} />
                      </label>
                    ))}
                  </div>
                ) : (
                  <div className="pl-6 mt-1 text-xs">
                    <p className="text-ast-muted">Before: {p.before}</p>
                    <p className="text-ast-text">After: {p.after}</p>
                  </div>
                )}
                {p.quotes.map((q, j) => (
                  <p key={j} className="pl-6 mt-1 text-[11px] text-ast-muted break-words">&ldquo;{q}&rdquo;</p>
                ))}
              </li>
            ))}
          </ol>
          <div className="flex flex-wrap gap-3 mt-2">
            <button
              type="button"
              disabled={busy || chosen.length === 0}
              onClick={() => publish(chosen.map(({ kind, title, before, after }) => ({ kind, title, before, after })))}
              className={BUTTON}
            >
              Publish {chosen.length || ""} picked
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => (confirming ? act(send(`${API}?id=${item.id}`, { method: "DELETE" })) : setConfirming(true))}
              className={`${BUTTON} ${confirming ? "text-ast-pink" : ""}`}
            >
              {confirming ? "Delete for good" : "Delete draft"}
            </button>
          </div>
        </>
      )}
      {error && <p role="alert" className="text-[11px] mt-2 text-ast-pink">{error}</p>}
    </details>
  );
}

/** `version` changes when a new draft is saved, which reloads the list. */
export default function EarningsDrafts({ version }: { version: number }) {
  const [items, setItems] = useState<AdminComparison[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch(API, { cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `Server error ${res.status}`);
      setItems(data.comparisons as AdminComparison[]);
      setError(null);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Failed");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, version]);

  return (
    <div className="border-t border-ast-border pt-3 mt-4">
      <h4 className="text-[10px] font-mono text-ast-muted uppercase tracking-wider">Drafts and published</h4>
      {error && <p role="alert" className="text-[11px] mt-2 text-ast-pink">{error}</p>}
      {items?.length === 0 && <p className="text-xs text-ast-muted mt-2">No drafts yet.</p>}
      {!!items?.length && (
        <div className="divide-y divide-ast-border">
          {items.map((item) => (
            <Draft key={`${item.id} ${item.publishedAt}`} item={item} onChanged={load} />
          ))}
        </div>
      )}
    </div>
  );
}

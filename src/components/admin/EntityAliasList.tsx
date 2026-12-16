"use client";

/**
 * An entity's aliases as chips, each with a remove button and an inline
 * confirm. Removing calls DELETE /api/admin/entities, which also sends the
 * alias's tags back to the resolution queue. The entity's own name has no
 * remove button.
 */

import { useState } from "react";
import { BTN_DANGER, BTN_SECONDARY } from "@/components/ui/styles";

export interface EntityAliasListProps {
  entityId: string;
  canonicalName: string;
  aliases: string[];
  onRemoved: (alias: string, unlinked: number) => void;
}

export default function EntityAliasList({ entityId, canonicalName, aliases, onRemoved }: EntityAliasListProps) {
  const [confirming, setConfirming] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);

  async function remove(alias: string) {
    setBusy(true);
    setStatus(null);
    try {
      const res = await fetch("/api/admin/entities", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ entity_id: entityId, alias }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not remove the alias");
      const unlinked = Number(data.unlinked) || 0;
      setConfirming(null);
      setStatus({
        ok: !data.warning,
        text: data.warning
          ? data.warning
          : `Removed "${alias}"${unlinked ? ` · ${unlinked.toLocaleString()} tag${unlinked === 1 ? "" : "s"} back in the queue` : ""}`,
      });
      onRemoved(alias, unlinked);
    } catch (err) {
      setStatus({ ok: false, text: err instanceof Error ? err.message : "Could not remove the alias" });
    } finally {
      setBusy(false);
    }
  }

  const isOwnName = (a: string) => a.toLowerCase() === canonicalName.toLowerCase();

  return (
    <div>
      <div className="text-[10px] font-mono text-ast-muted uppercase tracking-wider mb-1.5">Aliases</div>
      {aliases.length === 0 ? (
        <p className="text-xs text-ast-muted">No aliases</p>
      ) : (
        <ul className="flex flex-wrap gap-1.5">
          {aliases.map((alias) => (
            <li
              key={alias}
              className="inline-flex items-center gap-1 text-[11px] pl-2 pr-1 py-0.5 rounded-full border border-ast-border text-ast-text"
            >
              <span>{alias}</span>
              {!isOwnName(alias) && (
                <button
                  type="button"
                  onClick={() => setConfirming(alias)}
                  aria-label={`Remove alias ${alias}`}
                  title="Remove this alias"
                  className="w-4 h-4 leading-none rounded-full text-ast-muted hover:text-red-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ast-accent"
                >
                  ×
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {confirming && (
        <div role="group" aria-label={`Confirm removing ${confirming}`} className="mt-2 flex flex-wrap items-center gap-2 text-xs">
          <span className="text-ast-text">
            Remove &ldquo;{confirming}&rdquo; from {canonicalName}? Its tags go back to the resolution queue.
          </span>
          <button type="button" disabled={busy} onClick={() => void remove(confirming)} className={BTN_DANGER}>
            {busy ? "Removing…" : "Remove"}
          </button>
          <button type="button" disabled={busy} onClick={() => setConfirming(null)} className={BTN_SECONDARY}>
            Cancel
          </button>
        </div>
      )}
      <p role="status" aria-live="polite" className={`min-h-[1rem] mt-1.5 text-xs ${status?.ok === false ? "text-ast-pink" : "text-ast-mint"}`}>
        {status?.text}
      </p>
    </div>
  );
}

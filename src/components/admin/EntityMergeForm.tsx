"use client";

/**
 * "This should be an alias of…" for an entity created by mistake (e.g.
 * "Scopely Explore" → Scopely). Picks the entity to fold into, confirms, then
 * calls POST /api/admin/entities/merge. Admin only.
 */

import { useId, useState } from "react";
import { BTN_DANGER, BTN_SECONDARY, FIELD_LABEL, TEXT_INPUT } from "@/components/ui/styles";

export interface MergeOption {
  id: string;
  canonical_name: string;
}

export interface EntityMergeFormProps {
  entity: MergeOption;
  /** Every entity; the current one is left out of the list. */
  options: MergeOption[];
  onMerged: (targetId: string, result: Record<string, unknown>) => void;
}

export default function EntityMergeForm({ entity, options, onMerged }: EntityMergeFormProps) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [targetId, setTargetId] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const choices = options
    .filter((o) => o.id !== entity.id)
    .sort((a, b) => a.canonical_name.localeCompare(b.canonical_name));
  const target = choices.find((o) => o.id === targetId);

  async function merge() {
    if (!target) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/entities/merge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ source_id: entity.id, target_id: target.id }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not merge");
      onMerged(target.id, data.result ?? {});
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not merge");
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className={`${BTN_SECONDARY} mt-3`}>
        Make this an alias of another entity…
      </button>
    );
  }

  return (
    <div className="mt-3 rounded border border-ast-border bg-ast-bg/40 p-3">
      <label htmlFor={`${id}-target`} className={FIELD_LABEL}>
        Make &ldquo;{entity.canonical_name}&rdquo; an alias of
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <div className="w-72 max-w-full">
          <select
            id={`${id}-target`}
            value={targetId}
            onChange={(e) => {
              setTargetId(e.target.value);
              setConfirming(false);
            }}
            className={TEXT_INPUT}
          >
            <option value="">Choose an entity…</option>
            {choices.map((o) => (
              <option key={o.id} value={o.id}>{o.canonical_name}</option>
            ))}
          </select>
        </div>
        {!confirming ? (
          <button type="button" disabled={!target} onClick={() => setConfirming(true)} className={BTN_SECONDARY}>
            Continue
          </button>
        ) : null}
        <button
          type="button"
          onClick={() => {
            setOpen(false);
            setConfirming(false);
            setTargetId("");
            setError(null);
          }}
          className={BTN_SECONDARY}
        >
          Cancel
        </button>
      </div>
      {confirming && target && (
        <div role="group" aria-label="Confirm merge" className="mt-3 text-xs text-ast-text space-y-2">
          <p>
            &ldquo;{entity.canonical_name}&rdquo; will be deleted as an entity. Its name and aliases, its tags, follows,
            alerts and ownership records all move to <strong>{target.canonical_name}</strong>. This can&apos;t be undone from the admin page.
          </p>
          <button type="button" disabled={busy} onClick={() => void merge()} className={BTN_DANGER}>
            {busy ? "Merging…" : `Merge into ${target.canonical_name}`}
          </button>
        </div>
      )}
      {error && (
        <p role="alert" className="mt-2 text-xs text-ast-pink">{error}</p>
      )}
    </div>
  );
}

"use client";

/**
 * Owners of an entity, in Admin > Entities (migration 033, decision 008).
 * Lists current and past owners with End and Remove, lists what the entity
 * owns, and adds an owner: pick the company, its role, and optionally the
 * stake, start date and a source link. Holdings are edited from the owned
 * company's row.
 */

import { useCallback, useEffect, useId, useState } from "react";
import { BTN_DANGER, BTN_PRIMARY, BTN_SECONDARY, FIELD_LABEL, TEXT_INPUT } from "@/components/ui/styles";
import {
  OWNERSHIP_ROLES,
  ROLE_LABEL,
  describeLink,
  type EntityOwnership,
  type OwnershipLink,
  type OwnershipRole,
} from "@/lib/ownership";

export interface OwnershipOption {
  id: string;
  canonical_name: string;
}

export interface EntityOwnershipEditorProps {
  entity: OwnershipOption;
  /** Every entity; the current one is left out of the owner picker. */
  options: OwnershipOption[];
}

const EMPTY_FORM = { ownerId: "", role: "co-owner" as OwnershipRole, stake: "", since: "", source: "" };

export default function EntityOwnershipEditor({ entity, options }: EntityOwnershipEditorProps) {
  const id = useId();
  const [data, setData] = useState<EntityOwnership | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/admin/entities/ownership?entity_id=${encodeURIComponent(entity.id)}`);
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || "Could not load owners");
      setData({ owners: json.owners ?? [], holdings: json.holdings ?? [] });
      setLoadError(null);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Could not load owners");
    }
  }, [entity.id]);

  useEffect(() => {
    void load();
  }, [load]);

  async function send(method: "POST" | "PATCH" | "DELETE", body: Record<string, unknown>) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/entities/ownership", {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || "Could not save");
      await load();
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function add() {
    const ok = await send("POST", {
      owner_id: form.ownerId,
      owned_id: entity.id,
      role: form.role,
      stake_pct: form.stake.trim() || null,
      since: form.since || null,
      source_url: form.source.trim() || null,
    });
    if (ok) {
      setForm(EMPTY_FORM);
      setAdding(false);
    }
  }

  const choices = options
    .filter((o) => o.id !== entity.id)
    .sort((a, b) => a.canonical_name.localeCompare(b.canonical_name));

  return (
    <section aria-label={`Ownership of ${entity.canonical_name}`} className="mt-3">
      <h4 className={FIELD_LABEL}>Owners</h4>
      {loadError ? (
        <p role="alert" className="text-xs text-ast-pink">{loadError}</p>
      ) : !data ? (
        <p className="text-xs text-ast-muted">Loading…</p>
      ) : (
        <>
          {data.owners.length === 0 ? (
            <p className="text-xs text-ast-muted">No owners recorded.</p>
          ) : (
            <ul className="space-y-1">
              {data.owners.map((l) => (
                <OwnerRow
                  key={l.id}
                  link={l}
                  busy={busy}
                  onEnd={() => void send("PATCH", { id: l.id })}
                  onRemove={() => void send("DELETE", { id: l.id })}
                />
              ))}
            </ul>
          )}
          {data.holdings.length > 0 && (
            <p className="mt-2 text-xs text-ast-text">
              <span className="text-ast-muted">Owns: </span>
              {data.holdings.map((l) => `${l.entity.canonical_name} (${describeLink(l)})`).join(" · ")}
            </p>
          )}
        </>
      )}

      {!adding ? (
        <button type="button" disabled={!data} onClick={() => setAdding(true)} className={`${BTN_SECONDARY} mt-2`}>
          Add an owner…
        </button>
      ) : (
        <div className="mt-2 rounded border border-ast-border bg-ast-bg/40 p-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor={`${id}-owner`} className={FIELD_LABEL}>Owner</label>
              <select
                id={`${id}-owner`}
                value={form.ownerId}
                onChange={(e) => setForm({ ...form, ownerId: e.target.value })}
                className={TEXT_INPUT}
              >
                <option value="">Choose an entity…</option>
                {choices.map((o) => (
                  <option key={o.id} value={o.id}>{o.canonical_name}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor={`${id}-role`} className={FIELD_LABEL}>Role</label>
              <select
                id={`${id}-role`}
                value={form.role}
                onChange={(e) => setForm({ ...form, role: e.target.value as OwnershipRole })}
                className={TEXT_INPUT}
              >
                {OWNERSHIP_ROLES.map((r) => (
                  <option key={r} value={r}>{ROLE_LABEL[r]}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor={`${id}-stake`} className={FIELD_LABEL}>Stake % (optional)</label>
              <input
                id={`${id}-stake`}
                inputMode="decimal"
                value={form.stake}
                onChange={(e) => setForm({ ...form, stake: e.target.value })}
                placeholder="40"
                className={TEXT_INPUT}
              />
            </div>
            <div>
              <label htmlFor={`${id}-since`} className={FIELD_LABEL}>Since (optional)</label>
              <input
                id={`${id}-since`}
                type="date"
                value={form.since}
                onChange={(e) => setForm({ ...form, since: e.target.value })}
                className={`${TEXT_INPUT} dark:[color-scheme:dark]`}
              />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor={`${id}-source`} className={FIELD_LABEL}>Source link (optional)</label>
              <input
                id={`${id}-source`}
                type="url"
                value={form.source}
                onChange={(e) => setForm({ ...form, source: e.target.value })}
                placeholder="https://"
                className={TEXT_INPUT}
              />
            </div>
          </div>
          <p className="mt-2 text-[11px] text-ast-muted">
            Parent: controls it outright (one per company). Co-owner: shares control, like Jagex&apos;s two owners.
            Minority stake: owns part without control.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" disabled={!form.ownerId || busy} onClick={() => void add()} className={BTN_PRIMARY}>
              {busy ? "Saving…" : "Add owner"}
            </button>
            <button
              type="button"
              onClick={() => {
                setAdding(false);
                setForm(EMPTY_FORM);
                setError(null);
              }}
              className={BTN_SECONDARY}
            >
              Cancel
            </button>
          </div>
        </div>
      )}
      {error && (
        <p role="alert" className="mt-2 text-xs text-ast-pink">{error}</p>
      )}
    </section>
  );
}

function OwnerRow({
  link,
  busy,
  onEnd,
  onRemove,
}: {
  link: OwnershipLink;
  busy: boolean;
  onEnd: () => void;
  onRemove: () => void;
}) {
  const [confirmRemove, setConfirmRemove] = useState(false);
  const ended = !!link.until;
  return (
    <li className={`flex flex-wrap items-center gap-x-2 gap-y-1 text-xs ${ended ? "text-ast-muted" : "text-ast-text"}`}>
      <span className="min-w-0">
        {link.entity.canonical_name} <span className="text-ast-muted">({describeLink(link)})</span>
        {link.source_url && (
          <a href={link.source_url} target="_blank" rel="noopener noreferrer" className="ml-1 text-ast-accent hover:underline">
            source ↗
          </a>
        )}
      </span>
      <span className="flex gap-1.5">
        {!ended && (
          <button type="button" disabled={busy} onClick={onEnd} className={BTN_SECONDARY} title="Keep it as history, ended today">
            End
          </button>
        )}
        {!confirmRemove ? (
          <button type="button" disabled={busy} onClick={() => setConfirmRemove(true)} className={BTN_DANGER}>
            Remove
          </button>
        ) : (
          <>
            <button type="button" disabled={busy} onClick={onRemove} className={BTN_DANGER}>
              Remove for good
            </button>
            <button type="button" onClick={() => setConfirmRemove(false)} className={BTN_SECONDARY}>
              Keep
            </button>
          </>
        )}
      </span>
    </li>
  );
}

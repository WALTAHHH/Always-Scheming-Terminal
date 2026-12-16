"use client";

/**
 * Edit an existing entity's ticker, public flag and segment from the admin
 * All entities table (PATCH /api/admin/entities). Admin only.
 */

import { useId, useState } from "react";
import { ENTITY_SEGMENTS } from "@/lib/new-entity";
import { BTN_PRIMARY, CHOICE_INPUT, FIELD_LABEL, TEXT_INPUT } from "@/components/ui/styles";

export interface EditableEntity {
  id: string;
  canonical_name: string;
  ticker: string | null;
  is_public: boolean;
  segment: string | null;
}

export interface EntityEditFormProps {
  entity: EditableEntity;
  onSaved: (updated: EditableEntity) => void;
}

export default function EntityEditForm({ entity, onSaved }: EntityEditFormProps) {
  const id = useId();
  const [isPublic, setIsPublic] = useState(!!entity.is_public);
  const [ticker, setTicker] = useState(entity.ticker ?? "");
  const [segment, setSegment] = useState(entity.segment ?? "");
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);

  const dirty =
    isPublic !== !!entity.is_public ||
    (isPublic ? ticker.trim().toUpperCase() : "") !== (entity.ticker ?? "") ||
    segment !== (entity.segment ?? "");

  async function save() {
    setSaving(true);
    setStatus(null);
    try {
      const res = await fetch("/api/admin/entities", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: entity.id,
          is_public: isPublic,
          ticker: isPublic ? ticker : null,
          ...(segment !== (entity.segment ?? "") ? { segment: segment || null } : {}),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not save");
      const updated: EditableEntity = { ...entity, ...data.entity };
      setTicker(updated.ticker ?? "");
      setStatus({ ok: true, text: "Saved" });
      onSaved(updated);
    } catch (err) {
      setStatus({ ok: false, text: err instanceof Error ? err.message : "Could not save" });
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      aria-label={`Edit ${entity.canonical_name}`}
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
      className="mt-3"
    >
      <div className="text-[10px] font-mono text-ast-muted uppercase tracking-wider mb-1.5">Details</div>
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex items-center gap-2 pb-2">
          <input
            id={`${id}-public`}
            type="checkbox"
            checked={isPublic}
            onChange={(e) => setIsPublic(e.target.checked)}
            className={CHOICE_INPUT}
          />
          <label htmlFor={`${id}-public`} className="text-xs text-ast-text">Publicly traded</label>
        </div>
        <div className="w-40">
          <label htmlFor={`${id}-ticker`} className={FIELD_LABEL}>Ticker</label>
          <input
            id={`${id}-ticker`}
            value={isPublic ? ticker : ""}
            disabled={!isPublic}
            onChange={(e) => setTicker(e.target.value)}
            placeholder={isPublic ? "DIS, 9697.T" : "Private"}
            className={`${TEXT_INPUT} disabled:opacity-50`}
          />
        </div>
        <div className="w-72 max-w-full">
          <label htmlFor={`${id}-segment`} className={FIELD_LABEL}>Segment</label>
          <select id={`${id}-segment`} value={segment} onChange={(e) => setSegment(e.target.value)} className={TEXT_INPUT}>
            <option value="">None</option>
            {entity.segment && !ENTITY_SEGMENTS.includes(entity.segment) && (
              <option value={entity.segment} disabled>{entity.segment} (unlisted)</option>
            )}
            {ENTITY_SEGMENTS.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
        </div>
        <button type="submit" disabled={saving || !dirty} className={BTN_PRIMARY}>
          {saving ? "Saving…" : "Save"}
        </button>
        <span role="status" aria-live="polite" className={`pb-2 text-xs ${status?.ok === false ? "text-ast-pink" : "text-ast-mint"}`}>
          {status?.text}
        </span>
      </div>
      <p className="mt-1.5 text-[11px] text-ast-muted">Use the Yahoo Finance symbol. Non-US listings need the exchange suffix, e.g. 9697.T for Tokyo.</p>
    </form>
  );
}

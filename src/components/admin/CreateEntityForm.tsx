"use client";

/**
 * Inline form in the entity resolution queue for a tag that has no entity yet
 * (e.g. "Disney"). Creates the entity with POST /api/admin/entities, which
 * also saves its canonical alias and links the matching tags.
 */

import { useId, useState } from "react";
import { ENTITY_SEGMENTS, ENTITY_TYPES } from "@/lib/new-entity";
import { BTN_PRIMARY, BTN_SECONDARY_LG, CHOICE_INPUT, FIELD_LABEL, TEXT_INPUT } from "@/components/ui/styles";

export interface CreatedEntity {
  entity: string;
  linked: number;
  warning: string | null;
}

export interface CreateEntityFormProps {
  /** The unresolved tag; prefills the name. */
  tag: string;
  onCreated: (result: CreatedEntity) => void;
  onCancel: () => void;
}

export default function CreateEntityForm({ tag, onCreated, onCancel }: CreateEntityFormProps) {
  const id = useId();
  const [name, setName] = useState(tag);
  const [type, setType] = useState<string>("company");
  const [segment, setSegment] = useState("");
  const [isPublic, setIsPublic] = useState(false);
  const [ticker, setTicker] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    if (!name.trim()) return;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/entities", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          canonical_name: name,
          entity_type: type,
          segment: segment || null,
          is_public: isPublic,
          ticker: isPublic ? ticker : "",
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not create the entity");
      onCreated({ entity: data.entity ?? name.trim(), linked: Number(data.linked) || 0, warning: data.warning ?? null });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create the entity");
      setSaving(false);
    }
  }

  return (
    <form
      aria-label={`New entity for ${tag}`}
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
      className="mt-3 rounded border border-ast-border bg-ast-bg/40 p-3"
    >
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="sm:col-span-2">
          <label htmlFor={`${id}-name`} className={FIELD_LABEL}>Entity name</label>
          <input
            id={`${id}-name`}
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            className={TEXT_INPUT}
          />
        </div>
        <div>
          <label htmlFor={`${id}-segment`} className={FIELD_LABEL}>Segment (optional)</label>
          <select id={`${id}-segment`} value={segment} onChange={(e) => setSegment(e.target.value)} className={TEXT_INPUT}>
            <option value="">None</option>
            {ENTITY_SEGMENTS.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor={`${id}-type`} className={FIELD_LABEL}>Type</label>
          <select id={`${id}-type`} value={type} onChange={(e) => setType(e.target.value)} className={TEXT_INPUT}>
            {ENTITY_TYPES.map((t) => (
              <option key={t} value={t}>{t}</option>
            ))}
          </select>
        </div>
        <div className="flex items-center gap-2 sm:col-span-2">
          <input
            id={`${id}-public`}
            type="checkbox"
            checked={isPublic}
            onChange={(e) => setIsPublic(e.target.checked)}
            className={CHOICE_INPUT}
          />
          <label htmlFor={`${id}-public`} className="text-xs text-ast-text">Publicly traded</label>
          {isPublic && (
            <>
              <label htmlFor={`${id}-ticker`} className="sr-only">Ticker</label>
              <input
                id={`${id}-ticker`}
                value={ticker}
                onChange={(e) => setTicker(e.target.value)}
                placeholder="Yahoo symbol: DIS, 9697.T"
                className={`${TEXT_INPUT} ml-2 max-w-[12rem]`}
              />
            </>
          )}
        </div>
      </div>
      {error && (
        <p role="alert" className="mt-2 text-xs text-ast-pink">{error}</p>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="submit" disabled={saving || !name.trim()} className={BTN_PRIMARY}>
          {saving ? "Creating…" : "Create entity"}
        </button>
        <button type="button" onClick={onCancel} className={BTN_SECONDARY_LG}>
          Cancel
        </button>
      </div>
    </form>
  );
}

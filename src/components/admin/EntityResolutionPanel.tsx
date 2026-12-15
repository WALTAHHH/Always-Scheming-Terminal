"use client";

/**
 * Entity resolution triage queue for the admin Entities tab.
 *
 * Shows how many company tags resolve to a known entity, then lists the most
 * common tags that don't, one row each, with the fix next to it:
 *   - a tag whose text already equals an entity name gets a one-click
 *     "Map to <name>" (the match is exact, so it is safe to save directly);
 *   - "possible match" chips open the alias form prefilled with that entity,
 *     focused on Save, so a click then Enter saves it. They don't save on their
 *     own because a tag can offer more than one candidate and there is no undo;
 *   - "Add alias" opens the form empty-ish (prefilled with the tag) with
 *     autocomplete against /api/v1/entity-aliases.
 *   - "New entity" is for a tag with no entity at all (e.g. "Disney"): it
 *     creates one through POST /api/admin/entities, which links the tags.
 *
 * Data: `entityResolution` from /api/admin/pipeline. Writes: POST
 * /api/v1/entity-aliases with `{ alias, canonical_name }`.
 */

import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import AdminCard from "./AdminCard";
import CreateEntityForm, { type CreatedEntity } from "./CreateEntityForm";
import { BTN_PRIMARY, BTN_SECONDARY, BTN_SECONDARY_LG, TEXT_INPUT } from "@/components/ui/styles";

export interface UnresolvedTag {
  value: string;
  count: number;
  candidates: string[];
}

export interface EntityResolutionStats {
  total: number;
  resolved: number;
  resolvedPct: number;
  topUnresolved: UnresolvedTag[];
}

export interface EntityResolutionPanelProps {
  /** Canonical entity names, used to spot tags that only need an exact alias. */
  entityNames: string[];
  /** Called after an alias is saved, so the caller can refresh its entity data. */
  onAliasSaved?: () => void;
}

/** The entity whose canonical name equals the tag, ignoring case, if any. */
export function findExactEntity(tag: string, entityNames: string[]): string | null {
  const lower = tag.toLowerCase();
  return entityNames.find((name) => name.toLowerCase() === lower) ?? null;
}

/** What each fix does, shown as a helper line (works on phones) and as hover text. */
export const ADD_ALIAS_HINT = "The tag is another name for an entity we already track (e.g. \"Xbox\" → Microsoft).";
export const NEW_ENTITY_HINT = "The tag is a company we don't track yet (e.g. Disney). Creates it and links these tags.";

interface FormState {
  tag: string;
  input: string;
  saving: boolean;
}

export default function EntityResolutionPanel({ entityNames, onAliasSaved }: EntityResolutionPanelProps) {
  const [stats, setStats] = useState<EntityResolutionStats | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [form, setForm] = useState<FormState | null>(null);
  const [rowError, setRowError] = useState<{ tag: string; message: string } | null>(null);
  const [savingTag, setSavingTag] = useState<string | null>(null);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [highlighted, setHighlighted] = useState(-1);
  const [toast, setToast] = useState("");
  const [creating, setCreating] = useState<string | null>(null);
  const latestQuery = useRef("");
  const saveButtonRef = useRef<HTMLButtonElement | null>(null);
  const focusSaveNext = useRef(false);
  const rowButtonRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const focusRowAfterClose = useRef<string | null>(null);
  const statusRef = useRef<HTMLParagraphElement | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/pipeline", { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      setStats(data.entityResolution ?? null);
      setLoadError(null);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Failed to load");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (focusSaveNext.current && form) {
      focusSaveNext.current = false;
      saveButtonRef.current?.focus();
    }
  }, [form]);

  // After the form closes, put focus back on the row's "Add alias" button.
  useEffect(() => {
    if (form || creating || !focusRowAfterClose.current) return;
    rowButtonRefs.current[focusRowAfterClose.current]?.focus();
    focusRowAfterClose.current = null;
  }, [form, creating]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(""), 4000);
    return () => clearTimeout(t);
  }, [toast]);

  function openForm(tag: string, input: string, focusSave: boolean) {
    setCreating(null);
    focusSaveNext.current = focusSave;
    setForm({ tag, input, saving: false });
    setSuggestions([]);
    setHighlighted(-1);
    setRowError(null);
  }

  function closeForm() {
    const tag = form?.tag;
    setForm(null);
    setSuggestions([]);
    setHighlighted(-1);
    focusRowAfterClose.current = tag ?? null;
  }

  function onEntityCreated(tag: string, result: CreatedEntity) {
    setCreating(null);
    setStats((st) => (st ? { ...st, topUnresolved: st.topUnresolved.filter((t) => t.value !== tag) } : st));
    const linkedText = ` · ${result.linked.toLocaleString()} tag${result.linked === 1 ? "" : "s"} linked`;
    setToast(`Created "${result.entity}"${linkedText}${result.warning ? `. ${result.warning}` : ""}`);
    statusRef.current?.focus();
    onAliasSaved?.();
    void load();
  }

  async function save(tag: string, canonical: string) {
    const name = canonical.trim();
    if (!name) return;
    setSavingTag(tag);
    setRowError(null);
    if (form?.tag === tag) setForm({ ...form, saving: true });
    try {
      const res = await fetch("/api/v1/entity-aliases", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ alias: tag, canonical_name: name }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Failed to save");
      setForm(null);
      setSuggestions([]);
      setStats((s) => (s ? { ...s, topUnresolved: s.topUnresolved.filter((t) => t.value !== tag) } : s));
      const linked = typeof data.linked === "number" ? data.linked : null;
      const linkedText = linked === null ? "" : ` · ${linked.toLocaleString()} tag${linked === 1 ? "" : "s"} linked`;
      setToast(
        data.alreadyExisted
          ? `"${tag}" was already an alias of "${data.entity ?? name}"${linkedText}`
          : `"${tag}" → "${data.entity ?? name}" saved${linkedText}`
      );
      // The saved row disappears; keep keyboard focus on the confirmation.
      statusRef.current?.focus();
      onAliasSaved?.();
      void load();
    } catch (err) {
      setRowError({ tag, message: err instanceof Error ? err.message : "Failed to save" });
      setForm((f) => (f && f.tag === tag ? { ...f, saving: false } : f));
    } finally {
      setSavingTag(null);
    }
  }

  async function onInputChange(value: string) {
    if (!form) return;
    setForm({ ...form, input: value });
    setHighlighted(-1);
    latestQuery.current = value;
    if (value.length < 2) {
      setSuggestions([]);
      return;
    }
    try {
      const r = await fetch(`/api/v1/entity-aliases?search=${encodeURIComponent(value)}`);
      const d = await r.json();
      // Ignore a response that arrives after the input has moved on.
      if (latestQuery.current !== value) return;
      setSuggestions(Array.isArray(d.results) ? d.results : []);
    } catch {
      setSuggestions([]);
    }
  }

  function pickSuggestion(value: string) {
    if (!form) return;
    latestQuery.current = value;
    setForm({ ...form, input: value });
    setSuggestions([]);
    setHighlighted(-1);
  }

  function onInputKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Escape") {
      e.preventDefault();
      if (suggestions.length) {
        setSuggestions([]);
        setHighlighted(-1);
      } else {
        closeForm();
      }
      return;
    }
    if (!suggestions.length) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlighted((i) => (i + 1) % suggestions.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlighted((i) => (i <= 0 ? suggestions.length - 1 : i - 1));
    } else if ((e.key === "Enter" || e.key === "Tab") && highlighted >= 0) {
      e.preventDefault();
      pickSuggestion(suggestions[highlighted]);
    }
  }

  const header = stats ? (
    <span className="text-[11px] text-ast-muted tabular-nums">{stats.topUnresolved.length} to review</span>
  ) : null;

  if (loadError && !stats) {
    return (
      <AdminCard title="Entity resolution">
        <p className="text-xs text-ast-pink mb-3">Couldn&apos;t load resolution stats ({loadError}).</p>
        <button type="button" onClick={() => void load()} className={BTN_SECONDARY}>
          Retry
        </button>
      </AdminCard>
    );
  }

  if (!stats) {
    return (
      <AdminCard title="Entity resolution">
        <p className="text-xs text-ast-muted">Loading resolution stats…</p>
      </AdminCard>
    );
  }

  const pct = Math.max(0, Math.min(100, stats.resolvedPct));

  return (
    <AdminCard title="Entity resolution" action={header}>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="text-2xl font-semibold tabular-nums text-ast-text">{pct.toFixed(1)}%</span>
        <span className="text-xs text-ast-muted tabular-nums">
          {stats.resolved.toLocaleString()} / {stats.total.toLocaleString()} company tags resolve to an entity
        </span>
      </div>
      <div
        className="mt-2 h-1.5 rounded bg-ast-border/60"
        role="progressbar"
        aria-label="Company tags resolved"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(pct)}
      >
        <div className="h-full rounded bg-ast-accent" style={{ width: `${pct}%` }} />
      </div>
      <p ref={statusRef} tabIndex={-1} role="status" aria-live="polite" className="min-h-[1rem] mt-2 text-xs text-ast-mint focus:outline-none">
        {toast}
      </p>

      {stats.topUnresolved.length === 0 ? (
        <p className="mt-2 text-xs text-ast-muted">All of the most common company tags resolve.</p>
      ) : (
        <div className="mt-2 -mx-5 border-t border-ast-border">
          <dl id="resolution-fix-help" className="px-5 py-2.5 border-b border-ast-border grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[11px] leading-snug">
            <dt className="font-mono uppercase tracking-wider text-ast-text">Add alias</dt>
            <dd className="text-ast-muted">{ADD_ALIAS_HINT}</dd>
            <dt className="font-mono uppercase tracking-wider text-ast-text">New entity</dt>
            <dd className="text-ast-muted">{NEW_ENTITY_HINT}</dd>
          </dl>
          <div className="hidden sm:grid grid-cols-[3.5rem_1fr_auto] gap-3 px-5 py-2 text-[10px] font-mono uppercase tracking-wider text-ast-muted">
            <span className="text-right">Tags</span>
            <span>Unresolved tag · possible match</span>
            <span />
          </div>
          <ul className="divide-y divide-ast-border">
            {stats.topUnresolved.map((tag, i) => {
              const exact = findExactEntity(tag.value, entityNames);
              const isOpen = form?.tag === tag.value;
              const busy = savingTag === tag.value;
              const inputId = `alias-input-${i}`;
              const listId = `alias-list-${i}`;
              return (
                <li
                  key={tag.value}
                  data-testid="unresolved-row"
                  className="grid grid-cols-[3.5rem_1fr] sm:grid-cols-[3.5rem_1fr_auto] items-start gap-x-3 gap-y-2 px-5 py-3"
                >
                  <span className="text-right text-sm tabular-nums text-ast-text">{tag.count}</span>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-sm text-ast-text">
                      <span className="break-words">{tag.value}</span>
                      {exact && (
                        <span className="text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded-full border border-ast-gold/40 text-ast-gold">
                          Needs alias
                        </span>
                      )}
                    </div>
                    {tag.candidates?.length > 0 && (
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                        <span className="text-[10px] font-mono uppercase tracking-wider text-ast-muted">Match?</span>
                        {tag.candidates.map((c) => (
                          <button
                            key={c}
                            type="button"
                            onClick={() => openForm(tag.value, c, true)}
                            aria-label={`Map ${tag.value} to ${c}`}
                            className="px-2 py-0.5 rounded-full border border-ast-accent/40 text-xs text-ast-accent hover:bg-ast-accent/10 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ast-accent"
                          >
                            {c}
                          </button>
                        ))}
                      </div>
                    )}
                    {isOpen && form && (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          void save(tag.value, form.input);
                        }}
                        className="mt-3 flex flex-col sm:flex-row gap-2"
                      >
                        <label htmlFor={inputId} className="sr-only">
                          Entity for {tag.value}
                        </label>
                        <div className="relative flex-1 min-w-0">
                          <input
                            id={inputId}
                            role="combobox"
                            aria-autocomplete="list"
                            aria-expanded={suggestions.length > 0}
                            aria-controls={listId}
                            aria-activedescendant={highlighted >= 0 ? `${listId}-${highlighted}` : undefined}
                            autoComplete="off"
                            autoFocus={!focusSaveNext.current}
                            value={form.input}
                            onChange={(e) => void onInputChange(e.target.value)}
                            onKeyDown={onInputKeyDown}
                            placeholder="Entity name…"
                            className={TEXT_INPUT}
                          />
                          {suggestions.length > 0 && (
                            <ul
                              id={listId}
                              role="listbox"
                              className="absolute top-full left-0 right-0 mt-1 bg-ast-surface border border-ast-border rounded shadow-lg z-10 py-1"
                            >
                              {suggestions.map((s, index) => (
                                <li
                                  key={s}
                                  id={`${listId}-${index}`}
                                  role="option"
                                  aria-selected={index === highlighted}
                                  onMouseDown={(e) => {
                                    e.preventDefault();
                                    pickSuggestion(s);
                                  }}
                                  className={`px-3 py-1.5 text-xs font-mono cursor-pointer ${
                                    index === highlighted ? "bg-ast-bg text-ast-accent" : "text-ast-text hover:bg-ast-bg"
                                  }`}
                                >
                                  {s}
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                        <button
                          ref={saveButtonRef}
                          type="submit"
                          disabled={form.saving || !form.input.trim()}
                          className={BTN_PRIMARY}
                        >
                          {form.saving ? "Saving…" : "Save alias"}
                        </button>
                        <button type="button" onClick={closeForm} className={BTN_SECONDARY_LG}>
                          Cancel
                        </button>
                      </form>
                    )}
                    {creating === tag.value && (
                      <CreateEntityForm
                        tag={tag.value}
                        onCreated={(r) => onEntityCreated(tag.value, r)}
                        onCancel={() => {
                          setCreating(null);
                          focusRowAfterClose.current = tag.value;
                        }}
                      />
                    )}
                    {rowError?.tag === tag.value && (
                      <p role="alert" className="mt-1.5 text-xs text-ast-pink">
                        {rowError.message}
                      </p>
                    )}
                  </div>
                  <div className="col-start-2 sm:col-start-auto justify-self-start sm:justify-self-end">
                    {exact ? (
                      <button
                        type="button"
                        ref={(el) => {
                          rowButtonRefs.current[tag.value] = el;
                        }}
                        onClick={() => void save(tag.value, exact)}
                        disabled={busy}
                        className={BTN_PRIMARY}
                      >
                        {busy ? "Saving…" : `Map to ${exact}`}
                      </button>
                    ) : isOpen || creating === tag.value ? null : (
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          ref={(el) => {
                            rowButtonRefs.current[tag.value] = el;
                          }}
                          aria-expanded={false}
                          onClick={() => openForm(tag.value, tag.value, false)}
                          title={ADD_ALIAS_HINT}
                          aria-describedby="resolution-fix-help"
                          className={BTN_SECONDARY}
                        >
                          Add alias
                        </button>
                        <button
                          type="button"
                          aria-expanded={false}
                          aria-label={`New entity for ${tag.value}`}
                          onClick={() => {
                            closeForm();
                            focusRowAfterClose.current = null;
                            setRowError(null);
                            setCreating(tag.value);
                          }}
                          title={NEW_ENTITY_HINT}
                          aria-describedby="resolution-fix-help"
                          className={BTN_SECONDARY}
                        >
                          New entity
                        </button>
                      </div>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </AdminCard>
  );
}

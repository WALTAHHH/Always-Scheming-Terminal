"use client";

/**
 * Admin > Tags (decision 033). "Suggest tags" asks Gemini for new themes or
 * categories from recent items that have no tags or only loose ones. Each
 * proposal can be renamed, reworded, moved between theme and category, then
 * added or dismissed. Added tags can be renamed (every item follows),
 * reworded or removed later.
 */

import { useCallback, useEffect, useState } from "react";
import AdminCard from "@/components/admin/AdminCard";
import { BTN_DANGER, BTN_PRIMARY, BTN_SECONDARY, FIELD_LABEL, TEXT_INPUT } from "@/components/ui/styles";
import { normalizeSlug, type CustomTag, type CustomTagDimension } from "@/lib/custom-tags-shared";
import type { TagSuggestion } from "@/lib/tag-suggestions";

const TAGS_API = "/api/admin/custom-tags";
const SUGGEST_API = "/api/admin/tag-suggestions";

type AddedTag = CustomTag & { items: number };

async function send<T = Record<string, unknown>>(url: string, init: RequestInit): Promise<T> {
  const res = await fetch(url, { headers: { "Content-Type": "application/json" }, ...init });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Server error ${res.status}`);
  return data as T;
}

function DimensionSelect({ value, onChange, id }: { value: CustomTagDimension; onChange: (v: CustomTagDimension) => void; id: string }) {
  return (
    <select id={id} value={value} onChange={(e) => onChange(e.target.value as CustomTagDimension)} className={TEXT_INPUT}>
      <option value="theme">Theme (what it is about)</option>
      <option value="category">Category (kind of story)</option>
    </select>
  );
}

type SuggestionState = "open" | "added" | "dismissed";

function SuggestionCard({ s, index, disabled, onDone }: { s: TagSuggestion; index: number; disabled: boolean; onDone: () => void }) {
  const [slug, setSlug] = useState(s.slug);
  const [meaning, setMeaning] = useState(s.meaning);
  const [dimension, setDimension] = useState<CustomTagDimension>(s.dimension);
  const [showAll, setShowAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [state, setState] = useState<SuggestionState>("open");
  const [result, setResult] = useState<string | null>(null);
  const name = normalizeSlug(slug);
  const renamed = name !== s.slug;

  async function act(dismiss: boolean) {
    setBusy(true);
    setError(null);
    try {
      const body = { dimension, slug: name, meaning, ...(dismiss ? { action: "dismiss" } : { item_ids: s.items.map((i) => i.id) }) };
      const data = await send<{ applied?: { attempted: number; tagged: number } }>(TAGS_API, { method: "POST", body: JSON.stringify(body) });
      setState(dismiss ? "dismissed" : "added");
      if (!dismiss && data.applied) {
        setResult(`Added. ${data.applied.tagged} of ${s.items.length} suggested items now carry it; new items get it from the next ingest.`);
      }
      onDone();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy(false);
    }
  }

  if (state !== "open") {
    return (
      <div className="border border-ast-border rounded p-3 text-xs font-mono text-ast-muted">
        <span className="text-ast-text">{name}</span> · {state === "added" ? result ?? "Added." : "Dismissed. It won't be suggested again."}
      </div>
    );
  }

  const shown = showAll ? s.items : s.items.slice(0, 3);
  return (
    <div className="border border-ast-border rounded p-4 space-y-3" data-testid="tag-suggestion">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-[11px] font-mono text-ast-muted">
        <span className="text-ast-text">{s.items.length} items</span>
        <span>{s.kind === "loose-fit" ? `Narrower than "${s.narrows ?? "a current tag"}"` : "From untagged items"}</span>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor={`sg-name-${index}`} className={FIELD_LABEL}>Name</label>
          <input id={`sg-name-${index}`} value={slug} onChange={(e) => setSlug(e.target.value)} className={TEXT_INPUT} />
          {renamed && name ? <p className="mt-1 text-[11px] font-mono text-ast-muted">Saved as {name}</p> : null}
        </div>
        <div>
          <label htmlFor={`sg-dim-${index}`} className={FIELD_LABEL}>Type</label>
          <DimensionSelect id={`sg-dim-${index}`} value={dimension} onChange={setDimension} />
        </div>
      </div>
      <div>
        <label htmlFor={`sg-meaning-${index}`} className={FIELD_LABEL}>Meaning (the tagger reads this)</label>
        <textarea id={`sg-meaning-${index}`} value={meaning} onChange={(e) => setMeaning(e.target.value)} rows={3} className={TEXT_INPUT} />
      </div>
      <ul className="space-y-1 text-xs text-ast-text list-disc pl-4">
        {shown.map((it) => (
          <li key={it.id}>{it.title}</li>
        ))}
      </ul>
      {s.items.length > 3 ? (
        <button type="button" onClick={() => setShowAll((v) => !v)} className="text-[11px] font-mono text-ast-muted hover:text-ast-accent">
          {showAll ? "Show fewer" : `Show all ${s.items.length}`}
        </button>
      ) : null}
      {error ? <p role="alert" className="text-xs font-mono text-red-400">{error}</p> : null}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={BTN_PRIMARY} disabled={disabled || busy || !name} onClick={() => act(false)}>
          {busy ? "Saving…" : renamed ? `Add as ${name || "…"}` : "Add tag"}
        </button>
        <button type="button" className={BTN_SECONDARY} disabled={disabled || busy || !name} onClick={() => act(true)}>
          Dismiss
        </button>
      </div>
    </div>
  );
}

function AddedTagRow({ tag, onChanged }: { tag: AddedTag; onChanged: () => void }) {
  const [editing, setEditing] = useState(false);
  const [slug, setSlug] = useState(tag.slug);
  const [meaning, setMeaning] = useState(tag.meaning);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function act(work: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await work();
      setEditing(false);
      setConfirming(false);
      onChanged();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy(false);
    }
  }

  const save = () =>
    act(() => send(TAGS_API, { method: "PATCH", body: JSON.stringify({ id: tag.id, slug: normalizeSlug(slug), meaning }) }));
  const remove = () => act(() => send(`${TAGS_API}?id=${encodeURIComponent(tag.id)}`, { method: "DELETE" }));

  return (
    <li className="py-3 border-b border-ast-border last:border-b-0 space-y-2" data-testid="added-tag">
      {editing ? (
        <div className="space-y-2">
          <div>
            <label htmlFor={`tag-name-${tag.id}`} className={FIELD_LABEL}>Name</label>
            <input id={`tag-name-${tag.id}`} value={slug} onChange={(e) => setSlug(e.target.value)} className={TEXT_INPUT} />
            {normalizeSlug(slug) !== tag.slug ? (
              <p className="mt-1 text-[11px] font-mono text-ast-muted">
                Renames it to {normalizeSlug(slug) || "…"} on all {tag.items} items.
              </p>
            ) : null}
          </div>
          <div>
            <label htmlFor={`tag-meaning-${tag.id}`} className={FIELD_LABEL}>Meaning</label>
            <textarea id={`tag-meaning-${tag.id}`} value={meaning} onChange={(e) => setMeaning(e.target.value)} rows={3} className={TEXT_INPUT} />
          </div>
          <div className="flex gap-2">
            <button type="button" className={BTN_PRIMARY} disabled={busy || !normalizeSlug(slug)} onClick={save}>
              {busy ? "Saving…" : "Save"}
            </button>
            <button type="button" className={BTN_SECONDARY} disabled={busy} onClick={() => { setEditing(false); setSlug(tag.slug); setMeaning(tag.meaning); }}>
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm font-mono text-ast-text">
              {tag.slug} <span className="text-[11px] text-ast-muted">· {tag.dimension} · {tag.items} items</span>
            </p>
            <p className="text-xs text-ast-muted">{tag.meaning}</p>
          </div>
          <div className="flex gap-2">
            <button type="button" className={BTN_SECONDARY} onClick={() => setEditing(true)}>Rename or edit</button>
            {confirming ? (
              <>
                <button type="button" className={BTN_DANGER} disabled={busy} onClick={remove}>
                  {busy ? "Removing…" : `Remove from ${tag.items} items`}
                </button>
                <button type="button" className={BTN_SECONDARY} disabled={busy} onClick={() => setConfirming(false)}>Keep</button>
              </>
            ) : (
              <button type="button" className={BTN_DANGER} onClick={() => setConfirming(true)}>Remove</button>
            )}
          </div>
        </div>
      )}
      {error ? <p role="alert" className="text-xs font-mono text-red-400">{error}</p> : null}
    </li>
  );
}

export default function TagsPanel() {
  const [tags, setTags] = useState<AddedTag[]>([]);
  const [missing, setMissing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [suggestions, setSuggestions] = useState<TagSuggestion[] | null>(null);
  const [considered, setConsidered] = useState<{ untagged: number; tagged: number } | null>(null);
  const [suggesting, setSuggesting] = useState(false);
  const [suggestError, setSuggestError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await send<{ tags: AddedTag[]; missing: boolean }>(TAGS_API, { method: "GET" });
      setTags(data.tags);
      setMissing(data.missing);
      setLoadError(null);
    } catch (e: unknown) {
      setLoadError(e instanceof Error ? e.message : "Failed");
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function suggest() {
    setSuggesting(true);
    setSuggestError(null);
    try {
      const data = await send<{ suggestions: TagSuggestion[]; considered: { untagged: number; tagged: number } }>(SUGGEST_API, { method: "POST" });
      setSuggestions(data.suggestions);
      setConsidered(data.considered);
    } catch (e: unknown) {
      setSuggestError(e instanceof Error ? e.message : "Failed");
    } finally {
      setSuggesting(false);
    }
  }

  const active = tags.filter((t) => t.status === "active");
  const dismissed = tags.filter((t) => t.status === "dismissed");

  return (
    <div className="space-y-6">
      {missing ? (
        <p role="status" className="text-xs font-mono text-amber-400 border border-amber-400/40 rounded p-3">
          The tags table is missing. Run migration 044 before adding tags. Suggestions still work.
        </p>
      ) : null}

      <AdminCard
        title="Suggest tags"
        action={
          <button type="button" className={BTN_PRIMARY} onClick={suggest} disabled={suggesting}>
            {suggesting ? "Reading items…" : suggestions ? "Suggest again" : "Suggest tags"}
          </button>
        }
      >
        <p className="text-xs text-ast-muted mb-3">
          Reads the last 30 days: items with no tags, and a sample of tagged items whose tag may fit loosely. One AI call, about 20 to 60 seconds. Nothing changes until you add a tag.
        </p>
        {suggestError ? <p role="alert" className="text-xs font-mono text-red-400">{suggestError}</p> : null}
        {suggestions && considered ? (
          <p className="text-[11px] font-mono text-ast-muted mb-3">
            Read {considered.untagged} untagged and {considered.tagged} tagged items. {suggestions.length} suggestions.
          </p>
        ) : null}
        {suggestions && suggestions.length === 0 ? (
          <p className="text-xs text-ast-muted">No new tags worth adding this time.</p>
        ) : null}
        <div className="space-y-3">
          {(suggestions ?? []).map((s, i) => (
            <SuggestionCard key={`${s.dimension}:${s.slug}`} s={s} index={i} disabled={missing} onDone={load} />
          ))}
        </div>
      </AdminCard>

      <AdminCard title="Added tags" action={<span className="text-xs font-mono text-ast-muted tabular-nums">{active.length}</span>}>
        {loadError ? <p role="alert" className="text-xs font-mono text-red-400">{loadError}</p> : null}
        {active.length === 0 ? (
          <p className="text-xs text-ast-muted">None yet. Built-in tags are set in code and are not listed here.</p>
        ) : (
          <ul>
            {active.map((t) => (
              <AddedTagRow key={t.id} tag={t} onChanged={load} />
            ))}
          </ul>
        )}
        {dismissed.length > 0 ? (
          <details className="mt-4 text-xs font-mono text-ast-muted">
            <summary className="cursor-pointer">Dismissed ({dismissed.length})</summary>
            <ul className="mt-2 space-y-1">
              {dismissed.map((t) => (
                <li key={t.id} className="flex items-center justify-between gap-2">
                  <span>{t.slug} · {t.dimension}</span>
                  <button
                    type="button"
                    className={BTN_SECONDARY}
                    onClick={() => send(`${TAGS_API}?id=${encodeURIComponent(t.id)}`, { method: "DELETE" }).then(load, () => {})}
                  >
                    Allow again
                  </button>
                </li>
              ))}
            </ul>
          </details>
        ) : null}
      </AdminCard>
    </div>
  );
}

"use client";

/**
 * Admin > Tags (decision 040). "Suggest tags" asks Gemini for new themes or
 * categories from recent items that have no tags or only loose ones. Each
 * proposal can be renamed, reworded, moved between theme and category, then
 * added or dismissed. "All tags" lists every theme and category, built-in
 * and added, with how many items carry it: each can be renamed (every item
 * follows) or reworded; added tags can be removed and built-in ones turned
 * off (decision 043). Signal categories can only be reworded. Themes,
 * categories and dismissed tags are sections that start closed.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import AdminCard from "@/components/admin/AdminCard";
import { BTN_DANGER, BTN_PRIMARY, BTN_SECONDARY, FIELD_LABEL, TEXT_INPUT } from "@/components/ui/styles";
import { normalizeSlug, type BuiltinTagView, type CustomTag, type CustomTagDimension } from "@/lib/custom-tags-shared";
import type { TagSuggestion } from "@/lib/tag-suggestions";

const SECTION_SUMMARY =
  "cursor-pointer rounded py-3 text-[11px] font-mono uppercase tracking-wide text-ast-muted hover:text-ast-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ast-accent";

const TAGS_API = "/api/admin/custom-tags";
const SUGGEST_API = "/api/admin/tag-suggestions";

type AddedTag = CustomTag & { items: number };
type BuiltinTag = BuiltinTagView;

/** One line in "All tags": a built-in tag or an added one. */
interface TagLine {
  key: string;
  kind: "built-in" | "added";
  dimension: CustomTagDimension;
  slug: string;
  meaning: string;
  status: "active" | "off";
  items: number;
  locked: boolean;
  /** Who the server should change: a row id, or a built-in tag by code name. */
  target: { id: string } | { dimension: CustomTagDimension; builtin: string };
  /** The code name, when it was renamed. */
  codeName?: string;
}

function toLines(builtins: BuiltinTag[], added: AddedTag[]): TagLine[] {
  return [
    ...builtins.map((b): TagLine => ({
      key: `b:${b.dimension}:${b.builtin}`,
      kind: "built-in",
      dimension: b.dimension,
      slug: b.slug,
      meaning: b.meaning,
      status: b.status,
      items: b.items,
      locked: b.locked,
      target: b.id ? { id: b.id } : { dimension: b.dimension, builtin: b.builtin },
      codeName: b.slug !== b.builtin ? b.builtin : undefined,
    })),
    ...added
      .filter((t) => t.status === "active")
      .map((t): TagLine => ({
        key: `a:${t.id}`,
        kind: "added",
        dimension: t.dimension,
        slug: t.slug,
        meaning: t.meaning,
        status: "active",
        items: t.items,
        locked: false,
        target: { id: t.id },
      })),
  ].sort((a, b) => (a.status === b.status ? a.slug.localeCompare(b.slug) : a.status === "active" ? -1 : 1));
}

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

/** `onChanged` reloads the list and says whether that worked. */
function TagRow({ tag, canEdit, onChanged }: { tag: TagLine; canEdit: boolean; onChanged: () => Promise<boolean> }) {
  const [editing, setEditing] = useState(false);
  const [slug, setSlug] = useState(tag.slug);
  const [meaning, setMeaning] = useState(tag.meaning);
  const [confirming, setConfirming] = useState(false);
  /** What is being done, shown in place of the row until the reloaded list is in. */
  const [working, setWorking] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const domId = tag.key.replace(/[^a-z0-9-]/gi, "-");

  async function act(label: string, work: () => Promise<unknown>) {
    setWorking(label);
    setError(null);
    try {
      await work();
      setEditing(false);
      setConfirming(false);
      if (!(await onChanged())) setError("Saved, but the list did not reload, so this may be out of date. Refresh the page.");
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Failed");
    } finally {
      setWorking(null);
    }
  }

  const newName = normalizeSlug(slug);
  const patch = (label: string, body: Record<string, unknown>) =>
    act(label, () => send(TAGS_API, { method: "PATCH", body: JSON.stringify({ ...tag.target, ...body }) }));
  const save = () =>
    patch(
      !tag.locked && newName !== tag.slug ? `Renaming ${tag.slug} to ${newName} on ${tag.items} items…` : `Saving ${tag.slug}…`,
      tag.locked ? { meaning } : { slug: newName, meaning }
    );
  const remove = () =>
    tag.kind === "added" && "id" in tag.target
      ? act(`Removing ${tag.slug} from ${tag.items} items…`, () =>
          send(`${TAGS_API}?id=${encodeURIComponent((tag.target as { id: string }).id)}`, { method: "DELETE" }))
      : patch(`Turning off ${tag.slug} on ${tag.items} items…`, { status: "off" });
  const off = tag.status === "off";

  return (
    <li className={`py-3 border-b border-ast-border last:border-b-0 space-y-2 ${off ? "opacity-60" : ""}`} data-testid="tag-row">
      {working ? (
        <p role="status" className="flex items-center gap-2 py-1 text-xs font-mono text-ast-text">
          <span aria-hidden="true" className="h-3 w-3 shrink-0 rounded-full border-2 border-ast-border border-t-ast-accent motion-safe:animate-spin" />
          <span className="min-w-0 break-words">{working}</span>
        </p>
      ) : editing ? (
        <div className="space-y-2">
          <div>
            <label htmlFor={`tag-name-${domId}`} className={FIELD_LABEL}>Name</label>
            <input
              id={`tag-name-${domId}`}
              value={slug}
              onChange={(e) => setSlug(e.target.value)}
              className={TEXT_INPUT}
              disabled={tag.locked}
            />
            {tag.locked ? (
              <p className="mt-1 text-[11px] font-mono text-ast-muted">Signals or importance scores read this category by name, so its name stays.</p>
            ) : newName !== tag.slug ? (
              <p className="mt-1 text-[11px] font-mono text-ast-muted">
                Renames it to {newName || "…"} on all {tag.items} items.
              </p>
            ) : null}
          </div>
          <div>
            <label htmlFor={`tag-meaning-${domId}`} className={FIELD_LABEL}>Meaning (the tagger reads this)</label>
            <textarea id={`tag-meaning-${domId}`} value={meaning} onChange={(e) => setMeaning(e.target.value)} rows={3} className={TEXT_INPUT} />
          </div>
          <div className="flex gap-2">
            <button type="button" className={BTN_PRIMARY} disabled={!newName} onClick={save}>
              Save
            </button>
            <button type="button" className={BTN_SECONDARY} onClick={() => { setEditing(false); setSlug(tag.slug); setMeaning(tag.meaning); }}>
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 basis-full sm:basis-0 sm:flex-1">
            <p className="text-sm font-mono text-ast-text">
              {tag.slug}{" "}
              <span className="text-[11px] text-ast-muted">
                · {tag.kind}
                {tag.codeName ? ` (was ${tag.codeName})` : ""}
                {off ? " · off" : ` · ${tag.items} items`}
                {tag.locked ? " · name used by signals or scores" : ""}
              </span>
            </p>
            <p className="text-xs text-ast-muted">{tag.meaning}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {off ? (
              <button type="button" className={BTN_SECONDARY} disabled={!canEdit} onClick={() => patch(`Turning on ${tag.slug}…`, { status: "active" })}>
                Turn on
              </button>
            ) : (
              <>
                <button type="button" className={BTN_SECONDARY} disabled={!canEdit} onClick={() => setEditing(true)}>
                  {tag.locked ? "Edit meaning" : "Rename or edit"}
                </button>
                {tag.locked ? null : confirming ? (
                  <>
                    <button type="button" className={BTN_DANGER} onClick={remove}>
                      {`${tag.kind === "added" ? "Remove" : "Turn off"}: take off ${tag.items} items`}
                    </button>
                    <button type="button" className={BTN_SECONDARY} onClick={() => setConfirming(false)}>Keep</button>
                  </>
                ) : (
                  <button type="button" className={BTN_DANGER} disabled={!canEdit} onClick={() => setConfirming(true)}>
                    {tag.kind === "added" ? "Remove" : "Turn off"}
                  </button>
                )}
              </>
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
  const [builtins, setBuiltins] = useState<BuiltinTag[]>([]);
  const [builtinsEditable, setBuiltinsEditable] = useState(true);
  const [missing, setMissing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [suggestions, setSuggestions] = useState<TagSuggestion[] | null>(null);
  const [considered, setConsidered] = useState<{ untagged: number; tagged: number } | null>(null);
  const [suggesting, setSuggesting] = useState(false);
  const [suggestError, setSuggestError] = useState<string | null>(null);

  // Two saves close together reload twice, and the older answer can arrive last. It must not put old names back.
  const asked = useRef(0);
  const shown = useRef(0);

  const load = useCallback(async (): Promise<boolean> => {
    const turn = ++asked.current;
    try {
      const data = await send<{ tags: AddedTag[]; builtins?: BuiltinTag[]; builtinsEditable?: boolean; missing: boolean }>(TAGS_API, { method: "GET" });
      if (turn < shown.current) return true;
      shown.current = turn;
      setTags(data.tags);
      setBuiltins(data.builtins ?? []);
      setBuiltinsEditable(data.builtinsEditable ?? false);
      setMissing(data.missing);
      setLoadError(null);
      return true;
    } catch (e: unknown) {
      setLoadError(e instanceof Error ? e.message : "Failed");
      return false;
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

  const dismissed = tags.filter((t) => t.status === "dismissed");
  const lines = toLines(builtins, tags);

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

      <AdminCard title="All tags" action={<span className="text-xs font-mono text-ast-muted tabular-nums">{lines.filter((l) => l.status === "active").length}</span>}>
        {loadError ? <p role="alert" className="text-xs font-mono text-red-400">{loadError}</p> : null}
        <p className="text-xs text-ast-muted mb-3">
          Renaming changes the tag on every item. Turning a built-in tag off takes it off every item and stops the tagger giving it; its keyword rules stay in code.
        </p>
        {!missing && !builtinsEditable ? (
          <p role="status" className="text-xs font-mono text-amber-400 border border-amber-400/40 rounded p-3 mb-3">
            Run migration 045 to edit built-in tags. Added tags can be edited now.
          </p>
        ) : null}
        {(["theme", "category"] as const).map((dim) => {
          const group = lines.filter((l) => l.dimension === dim);
          return (
            <details key={dim} className="border-t border-ast-border">
              <summary className={SECTION_SUMMARY}>
                <h3 className="inline">
                  {dim === "theme" ? "Themes (what it is about)" : "Categories (kind of story)"} · {group.length}
                </h3>
              </summary>
              <ul>
                {group.map((l) => (
                  <TagRow key={l.key} tag={l} canEdit={!missing && (l.kind === "added" || builtinsEditable)} onChanged={load} />
                ))}
              </ul>
            </details>
          );
        })}
        {dismissed.length > 0 ? (
          <details className="border-t border-ast-border">
            <summary className={SECTION_SUMMARY}>Dismissed ({dismissed.length})</summary>
            <ul className="space-y-1 text-xs font-mono text-ast-muted">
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

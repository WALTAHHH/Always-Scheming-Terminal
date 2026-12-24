"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { track } from "@/lib/analytics";
import {
  describeFilters,
  isEmptyFilters,
  MAX_SAVED_FILTER_NAME,
  MAX_SAVED_FILTERS,
  sameFilters,
  type FilterState,
  type SavedFilter,
} from "@/lib/feed-filters";

type LoadState = "idle" | "loading" | "ready" | "error";

/**
 * The person's saved filter sets, loaded from /api/user/saved-filters the
 * first time `active` is true (the drawer opened), not on every page load.
 */
export function useSavedFilters(active: boolean) {
  const [state, setState] = useState<LoadState>("idle");
  const [saved, setSaved] = useState<SavedFilter[]>([]);

  const load = useCallback(async () => {
    setState("loading");
    try {
      const res = await fetch("/api/user/saved-filters", { cache: "no-store" });
      if (!res.ok) throw new Error(String(res.status));
      const json = (await res.json()) as { data?: SavedFilter[] };
      setSaved(json.data ?? []);
      setState("ready");
    } catch {
      setState("error");
    }
  }, []);

  useEffect(() => {
    if (active && state === "idle") void load();
  }, [active, state, load]);

  return { state, saved, setSaved, reload: load };
}

function sortByName(list: SavedFilter[]): SavedFilter[] {
  return [...list].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
}

interface SavedFiltersSectionProps {
  /** The feed's current filters. */
  filters: FilterState;
  /** Replace the feed's filters with a saved set. */
  onApply: (filters: FilterState) => void;
  /** True while the drawer is open; the list loads on the first open. */
  open: boolean;
}

/** "Saved" block at the top of the filter drawer: apply, save, delete. */
export function SavedFiltersSection({ filters, onApply, open }: SavedFiltersSectionProps) {
  const { state, saved, setSaved, reload } = useSavedFilters(open);
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const current = saved.find((s) => sameFilters(s.filters, filters)) ?? null;
  const canSave = !isEmptyFilters(filters) && !current && state === "ready";
  const atLimit = saved.length >= MAX_SAVED_FILTERS;

  // Leave the naming form when the filters it would save go away.
  useEffect(() => {
    if (naming && !canSave) setNaming(false);
  }, [naming, canSave]);

  useEffect(() => {
    if (naming) inputRef.current?.focus({ preventScroll: true });
  }, [naming]);

  const startNaming = () => {
    setError(null);
    setName("");
    setNaming(true);
  };

  const save = async () => {
    const trimmed = name.trim();
    if (!trimmed) {
      setError("Give it a name.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/user/saved-filters", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: trimmed, filters }),
      });
      const json = (await res.json().catch(() => ({}))) as { data?: SavedFilter; error?: string };
      if (!res.ok || !json.data) {
        setError(json.error ?? "Could not save. Try again.");
        return;
      }
      setSaved((list) => sortByName([...list, json.data as SavedFilter]));
      track("filter_saved", { saved_count: saved.length + 1 });
      setNaming(false);
      setName("");
    } catch {
      setError("Could not save. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };

  const remove = async (item: SavedFilter) => {
    setError(null);
    const before = saved;
    setSaved((list) => list.filter((s) => s.id !== item.id));
    try {
      const res = await fetch(`/api/user/saved-filters/${item.id}`, { method: "DELETE" });
      // 404: already gone (deleted in another tab), which is what was asked.
      if (!res.ok && res.status !== 404) throw new Error(String(res.status));
    } catch {
      setSaved(before);
      setError(`Could not delete "${item.name}". Try again.`);
    }
  };

  return (
    <div className="border-b border-ast-border/50 px-4 py-2.5" data-testid="saved-filters">
      <div className="flex items-center justify-between">
        <span className="uppercase tracking-widest text-[10px] font-semibold text-ast-muted">
          Saved{saved.length > 0 ? ` (${saved.length})` : ""}
        </span>
        {canSave && !naming && !atLimit && (
          <button
            type="button"
            onClick={startNaming}
            className="text-[10px] font-semibold text-ast-accent hover:text-ast-accent/80 transition-colors"
          >
            + Save these filters
          </button>
        )}
      </div>

      {state === "loading" && <p className="mt-2 text-[11px] text-ast-muted">Loading…</p>}

      {state === "error" && (
        <p className="mt-2 text-[11px] text-ast-muted">
          Could not load saved filters.{" "}
          <button type="button" onClick={() => void reload()} className="text-ast-accent hover:underline">
            Retry
          </button>
        </p>
      )}

      {state === "ready" && saved.length === 0 && !naming && (
        <p className="mt-2 text-[11px] leading-snug text-ast-muted">
          {isEmptyFilters(filters)
            ? "Pick filters below, then save them here to run again in one tap."
            : "Save these filters to run them again in one tap."}
        </p>
      )}

      {saved.length > 0 && (
        <ul className="mt-2 flex max-h-56 flex-col gap-1 overflow-y-auto">
          {saved.map((item) => {
            const isCurrent = current?.id === item.id;
            return (
              <li key={item.id} className="flex items-stretch gap-1">
                <button
                  type="button"
                  onClick={() => {
                    track("filter_applied", {});
                    onApply(item.filters);
                  }}
                  aria-pressed={isCurrent}
                  aria-label={`Apply saved filter ${item.name}: ${item.description}`}
                  title={describeFilters(item.filters)}
                  className={`flex-1 min-w-0 text-left rounded border px-2 py-1.5 text-xs transition-colors ${
                    isCurrent
                      ? "border-ast-accent/60 bg-ast-accent/10 text-ast-accent"
                      : "border-ast-border text-ast-text hover:bg-ast-surface/50"
                  }`}
                >
                  <span className="flex items-center gap-1.5">
                    {isCurrent && <span aria-hidden="true" className="text-[10px]">✓</span>}
                    <span className="truncate font-medium">{item.name}</span>
                  </span>
                  <span className="block truncate text-[10px] text-ast-muted">{item.description}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void remove(item)}
                  aria-label={`Delete saved filter ${item.name}`}
                  className="flex-shrink-0 rounded border border-ast-border px-2 text-ast-muted hover:border-ast-pink/50 hover:text-ast-pink transition-colors"
                >
                  ×
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {naming && (
        <form
          className="mt-2 flex flex-col gap-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <label className="text-[10px] font-semibold text-ast-text" htmlFor="saved-filter-name">
            Name this filter set
          </label>
          <p className="text-[10px] leading-snug text-ast-muted">{describeFilters(filters)}</p>
          <input
            ref={inputRef}
            id="saved-filter-name"
            type="text"
            value={name}
            maxLength={MAX_SAVED_FILTER_NAME}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.stopPropagation();
                setNaming(false);
              }
            }}
            placeholder="e.g. Tencent deals"
            className="w-full bg-ast-surface border border-ast-border rounded px-3 py-1.5 text-xs text-ast-text placeholder:text-ast-muted focus:border-ast-accent focus:outline-none transition-colors"
          />
          <div className="flex items-center gap-2">
            <button
              type="submit"
              disabled={busy}
              className="rounded border border-ast-accent/60 bg-ast-accent/15 px-2.5 py-1 text-[10px] font-semibold text-ast-accent hover:bg-ast-accent/25 disabled:opacity-60 transition-colors"
            >
              {busy ? "Saving…" : "Save"}
            </button>
            <button
              type="button"
              onClick={() => setNaming(false)}
              className="text-[10px] text-ast-muted hover:text-ast-text transition-colors"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {canSave && atLimit && (
        <p className="mt-2 text-[11px] text-ast-muted">
          You have {MAX_SAVED_FILTERS} saved filters, the most allowed. Delete one to save these.
        </p>
      )}

      {error && (
        <p role="alert" className="mt-2 text-[11px] text-ast-pink">
          {error}
        </p>
      )}

      {saved.length > 0 && (
        <p className="mt-2 text-[10px] leading-snug text-ast-muted">
          Your agent sees these too, through your API key (MCP or REST).
        </p>
      )}
    </div>
  );
}

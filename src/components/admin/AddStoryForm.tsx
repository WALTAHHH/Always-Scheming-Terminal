"use client";

/**
 * Admin > Pipeline: paste a link, get the story into AST (decision 064). One
 * field; more appear only when the page does not give its title or date.
 */

import { useState } from "react";
import AdminCard from "@/components/admin/AdminCard";
import { BTN_PRIMARY, BTN_SECONDARY, FIELD_LABEL, TEXT_INPUT } from "@/components/ui/styles";
import type { AddStoryResult, StoryDraft } from "@/lib/add-story";

type Added = Extract<AddStoryResult, { status: "added" }>;

const day = (iso: string) =>
  new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

export default function AddStoryForm({ onAdded }: { onAdded?: () => void }) {
  const [url, setUrl] = useState("");
  const [draft, setDraft] = useState<StoryDraft | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [exists, setExists] = useState<{ title: string; url: string; source: string } | null>(null);
  const [added, setAdded] = useState<Added | null>(null);
  const [removed, setRemoved] = useState(false);

  function clearMessages() {
    setError("");
    setExists(null);
    setAdded(null);
    setRemoved(false);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    clearMessages();
    setBusy(true);
    try {
      const res = await fetch("/api/admin/add-story", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(draft ?? { url }),
      });
      const data = (await res.json().catch(() => ({}))) as AddStoryResult & { error?: string };
      if (data.status === "added") {
        setAdded(data);
        setUrl("");
        setDraft(null);
        onAdded?.();
      } else if (data.status === "exists") {
        setExists(data.story);
        setDraft(null);
      } else if (data.status === "needs_details") {
        setDraft(data.draft);
        setReason(data.reason);
      } else {
        setError(data.error || "Could not add the story");
      }
    } catch {
      setError("Could not reach AST. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/admin/add-story?id=${id}`, { method: "DELETE" });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error);
      setAdded(null);
      setRemoved(true);
      onAdded?.();
    } catch (err) {
      setError((err instanceof Error && err.message) || "Could not remove the story");
    } finally {
      setBusy(false);
    }
  }

  const edit = (change: Partial<StoryDraft>) => setDraft((d) => d && { ...d, ...change });
  const tags = added ? [...added.story.tags.company, ...added.story.tags.category, ...added.story.tags.platform, ...added.story.tags.theme] : [];

  return (
    <AdminCard title="Add a story">
      <form onSubmit={submit}>
        <label htmlFor="add-story-url" className={FIELD_LABEL}>Link</label>
        <div className="flex flex-col sm:flex-row gap-2">
          <input
            id="add-story-url"
            type="text"
            inputMode="url"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            required
            value={url}
            disabled={busy}
            onChange={(e) => {
              setUrl(e.target.value);
              setDraft(null);
              clearMessages();
            }}
            placeholder="https://"
            className={TEXT_INPUT}
          />
          {!draft && (
            <button type="submit" disabled={busy || !url.trim()} className={`${BTN_PRIMARY} sm:shrink-0`}>
              {busy ? "Adding…" : "Add story"}
            </button>
          )}
        </div>

        {draft && (
          <div className="mt-4 space-y-3">
            <p role="status" className="text-xs text-ast-gold">{reason} Fill in what is missing.</p>
            <div>
              <label htmlFor="add-story-title" className={FIELD_LABEL}>Title *</label>
              <input id="add-story-title" required maxLength={300} value={draft.title} disabled={busy} onChange={(e) => edit({ title: e.target.value })} className={TEXT_INPUT} />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="add-story-date" className={FIELD_LABEL}>Published *</label>
                <input
                  id="add-story-date"
                  type="date"
                  required
                  value={draft.published_at.slice(0, 10)}
                  disabled={busy}
                  onChange={(e) => edit({ published_at: e.target.value })}
                  className={`${TEXT_INPUT} dark:[color-scheme:dark]`}
                />
              </div>
              <div>
                <label htmlFor="add-story-source" className={FIELD_LABEL}>Publisher</label>
                <input id="add-story-source" maxLength={80} value={draft.source_name} disabled={busy} onChange={(e) => edit({ source_name: e.target.value })} placeholder="The site's name if left empty" className={TEXT_INPUT} />
              </div>
            </div>
            <div>
              <label htmlFor="add-story-body" className={FIELD_LABEL}>Summary</label>
              <textarea id="add-story-body" rows={3} maxLength={1000} value={draft.body} disabled={busy} onChange={(e) => edit({ body: e.target.value })} className={TEXT_INPUT} />
              <p className="mt-1 text-[11px] text-ast-muted">A sentence or two helps AST tag and score the story.</p>
            </div>
            <div className="flex justify-end">
              <button type="submit" disabled={busy} className={BTN_PRIMARY}>{busy ? "Adding…" : "Add story"}</button>
            </div>
          </div>
        )}
      </form>

      {error && <p role="alert" className="mt-3 text-xs text-ast-pink">{error}</p>}
      {removed && <p role="status" className="mt-3 text-xs text-ast-muted">Story removed.</p>}
      {exists && (
        <p role="status" className="mt-3 text-xs text-ast-muted">
          Already in AST{exists.source && ` from ${exists.source}`}:{" "}
          <a href={exists.url} target="_blank" rel="noopener noreferrer" className="text-ast-accent underline underline-offset-2">{exists.title}</a>
        </p>
      )}
      {added && (
        <div role="status" className="mt-4 pt-3 border-t border-ast-border flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div className="min-w-0 text-xs text-ast-muted space-y-1.5">
            <p className="text-ast-mint">Added to the feed</p>
            <p>
              <a href={added.story.url} target="_blank" rel="noopener noreferrer" className="text-sm text-ast-text hover:text-ast-accent">{added.story.title}</a>
            </p>
            <p>
              {added.story.source}
              {added.newSource && " (new publisher)"}
              {added.story.published_at && ` · ${day(added.story.published_at)}`}
              {added.story.signal && ` · signal: ${added.story.signal}`}
            </p>
            <p>{tags.length > 0 ? `Tags: ${tags.join(", ")}` : "No tags found."}</p>
            {added.notes.map((n) => <p key={n} className="text-ast-gold">{n}</p>)}
          </div>
          <button type="button" onClick={() => remove(added.story.id)} disabled={busy} className={`${BTN_SECONDARY} self-start shrink-0`}>
            Remove
          </button>
        </div>
      )}
    </AdminCard>
  );
}

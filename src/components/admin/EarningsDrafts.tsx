"use client";

/**
 * Drafts waiting for a pick, and what is published. Tick the changes to keep,
 * reword them if needed, and publish. Ticks, order and saved wording are kept
 * (decision 057). The model's own list stays as it was.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import type { AdminComparison, DraftPick } from "@/lib/earnings-comparisons";
import { CHANGE_LIMITS, type EarningsChange } from "@/lib/earnings-changes";
import type { FoundChange } from "@/lib/earnings-diff";

const API = "/api/admin/earnings-comparisons";
const BUTTON = "px-3 py-1.5 text-xs border border-ast-border rounded text-ast-text hover:border-ast-accent disabled:opacity-50";
const FIELD =
  "w-full bg-ast-bg border border-ast-border rounded px-2 py-1.5 text-xs text-ast-text focus:outline-none focus:border-ast-accent";

type Wording = Pick<DraftPick, keyof typeof CHANGE_LIMITS>;
const FIELDS = ["title", "before", "after"] as const;

const sameWording = (a: Wording, b: Wording) => FIELDS.every((k) => a[k] === b[k]);

async function send(url: string, init: RequestInit): Promise<void> {
  const res = await fetch(url, { headers: { "Content-Type": "application/json" }, ...init });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Server error ${res.status}`);
}

/** The line the model copied from one report, so an admin can check a claim against it. */
function Source({ period, quote }: { period: string; quote: string | null }) {
  return (
    <p className="mt-1 border-l-2 border-ast-border pl-2 text-[11px] text-ast-muted break-words">
      {quote ? <>From the {period} report: &ldquo;{quote}&rdquo;</> : <>No matching text quoted from the {period} report</>}
    </p>
  );
}

interface ChangeProps {
  pick: DraftPick;
  found: FoundChange;
  previous: string;
  current: string;
}

function EditForm({ pick, found, previous, current, busy, onSave, onCancel }: ChangeProps & { busy: boolean; onSave: (w: Wording) => void; onCancel: () => void }) {
  const [wording, setWording] = useState<Wording>({ title: pick.title, before: pick.before, after: pick.after });
  const wrong = FIELDS.filter((k) => !wording[k].trim() || wording[k].trim().length > CHANGE_LIMITS[k]);
  const labels = { title: "Title", before: `Before (${previous})`, after: `After (${current})` };
  return (
    <form
      className="pl-6 mt-2 space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!busy && !wrong.length) onSave({ title: wording.title.trim(), before: wording.before.trim(), after: wording.after.trim() });
      }}
    >
      {FIELDS.map((k) => (
        <div key={k}>
          <label className="block text-[11px] text-ast-muted">
            {labels[k]}
            <textarea
              autoFocus={k === "title"}
              rows={k === "title" ? 2 : 4}
              value={wording[k]}
              onChange={(e) => setWording((w) => ({ ...w, [k]: e.target.value }))}
              className={`${FIELD} mt-1`}
            />
          </label>
          {wrong.includes(k) && (
            <p className="text-[11px] text-ast-pink">
              {wording[k].trim() ? `${wording[k].trim().length} characters. The limit is ${CHANGE_LIMITS[k]}.` : "This can't be empty."}
            </p>
          )}
          {k === "before" && <Source period={previous} quote={found.quote_before} />}
          {k === "after" && <Source period={current} quote={found.quote_after} />}
        </div>
      ))}
      <div className="flex gap-3">
        <button type="submit" disabled={busy || wrong.length > 0} className={BUTTON}>{busy ? "Saving..." : "Save edits"}</button>
        <button type="button" disabled={busy} onClick={onCancel} className={BUTTON}>Cancel</button>
      </div>
    </form>
  );
}

function ChangeText({ pick, found, previous, current }: ChangeProps) {
  return (
    <div className="pl-6 mt-1 space-y-2 text-xs">
      <div>
        <p className="text-ast-text"><span className="text-ast-muted">Before ({previous}):</span> {pick.before}</p>
        <Source period={previous} quote={found.quote_before} />
      </div>
      <div>
        <p className="text-ast-text"><span className="text-ast-muted">After ({current}):</span> {pick.after}</p>
        <Source period={current} quote={found.quote_after} />
      </div>
    </div>
  );
}

function Draft({ item, onChanged }: { item: AdminComparison; onChanged: () => void }) {
  const [picks, setPicks] = useState<DraftPick[]>(
    () => item.picks ?? item.found.map(({ title, before, after }, from) => ({ from, picked: false, title, before, after }))
  );
  /** The change being reworded, by its place in the model's list. */
  const [editing, setEditing] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  /** Publishing, unpublishing or deleting: nothing else may change until it ends. */
  const [acting, setActing] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const chosen = picks.filter((p) => p.picked);
  const periods = { previous: item.previous.period, current: item.current.period };

  // The newest picks, and the ones the server has. Clicks can outrun a save.
  const latest = useRef(picks);
  const stored = useRef(picks);
  const saving = useRef<Promise<boolean> | null>(null);

  async function run(work: () => Promise<void>): Promise<boolean> {
    setBusy(true);
    setSaved(false);
    setError(null);
    try {
      await work();
      return true;
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Failed");
      return false;
    } finally {
      setBusy(false);
    }
  }

  /** Sends the newest picks until the server has them, one write at a time so an older one never lands last. */
  async function flush(): Promise<boolean> {
    const ok = await run(async () => {
      while (stored.current !== latest.current) {
        const next = latest.current;
        await send(API, { method: "PATCH", body: JSON.stringify({ id: item.id, picks: next }) });
        stored.current = next;
      }
    });
    saving.current = null;
    if (ok) setSaved(true);
    else setPicks((latest.current = stored.current));
    return ok;
  }

  /** Shows the new state at once, and goes back to what the server has if it can't be saved. */
  function save(next: DraftPick[]): Promise<boolean> {
    latest.current = next;
    setPicks(next);
    return (saving.current ??= flush());
  }

  const change = (from: number, over: Partial<DraftPick>) =>
    save(latest.current.map((p) => (p.from === from ? { ...p, ...over } : p)));
  const moveUp = (from: number) => {
    const all = latest.current;
    const i = all.findIndex((p) => p.from === from);
    return i > 0 ? save(all.map((p, j) => (j === i - 1 ? all[i] : j === i ? all[i - 1] : p))) : undefined;
  };

  async function act(work: () => Promise<void>) {
    if (busy) return;
    setActing(true);
    const ok = await run(work);
    setActing(false);
    if (ok) onChanged();
  }

  const publish = () => {
    const changes: EarningsChange[] = chosen.map(({ from, title, before, after }) => ({ kind: item.found[from].kind, title, before, after }));
    return act(() => send(API, { method: "PATCH", body: JSON.stringify({ id: item.id, changes, picks }) }));
  };
  const unpublish = () => act(() => send(API, { method: "PATCH", body: JSON.stringify({ id: item.id, changes: null }) }));

  return (
    <details className="py-3">
      <summary className="cursor-pointer text-xs text-ast-text">
        <span className="font-medium">{item.ticker}</span> {item.current.period} against {item.previous.period}{" "}
        <span className={item.changes ? "text-ast-mint" : "text-ast-muted"}>
          {item.changes ? `Published, ${item.changes.length} of ${item.found.length} changes` : `Draft, ${item.found.length} changes`}
        </span>
      </summary>
      <p className="text-[11px] text-ast-muted mt-2">
        {item.model}.{" "}
        <a href={item.current.url} target="_blank" rel="noopener noreferrer" className="underline hover:text-ast-accent">{item.current.period} document</a>
        {", "}
        <a href={item.previous.url} target="_blank" rel="noopener noreferrer" className="underline hover:text-ast-accent">{item.previous.period} document</a>
      </p>

      {item.changes ? (
        <>
          <ol className="list-decimal pl-5 mt-2 space-y-1 text-xs text-ast-text">
            {item.changes.map((c) => (
              <li key={c.title}>{c.title}</li>
            ))}
          </ol>
          <p className="text-[11px] text-ast-muted mt-3">
            {item.picks
              ? "To change the wording, unpublish it first. Your edits are kept."
              : "Unpublishing this one goes back to the model's wording, because it was published before edits were kept."}
          </p>
          <button type="button" disabled={busy} onClick={unpublish} className={`${BUTTON} mt-2`}>
            Unpublish
          </button>
        </>
      ) : (
        <>
          <p className="text-[11px] text-ast-muted mt-1">
            Tick what readers should see. The drawer shows the first three before &quot;Show more&quot;. The lines in quotation marks are
            copied from the company&apos;s reports so you can check each change. Readers never see them.
          </p>
          <ol className="divide-y divide-ast-border mt-1">
            {picks.map((p, i) => {
              const found = item.found[p.from];
              return (
                <li key={p.from} className="py-3">
                  <div className="flex items-start gap-3">
                    <label className="flex-1 flex items-start gap-2 text-xs text-ast-text cursor-pointer">
                      <input type="checkbox" disabled={acting} checked={p.picked} onChange={(e) => void change(p.from, { picked: e.target.checked })} className="mt-0.5 accent-[var(--ast-accent)]" />
                      <span>
                        {p.title} <span className="text-ast-muted">{found.kind}{!sameWording(p, found) && ", edited"}</span>
                      </span>
                    </label>
                    {editing === null && (
                      <button type="button" disabled={acting} onClick={() => setEditing(p.from)} aria-label={`Edit: ${p.title}`} className="text-[11px] text-ast-muted hover:text-ast-accent">
                        Edit
                      </button>
                    )}
                    {i > 0 && (
                      <button type="button" disabled={acting} onClick={() => void moveUp(p.from)} aria-label={`Move up: ${p.title}`} className="text-[11px] text-ast-muted hover:text-ast-accent">
                        Move up
                      </button>
                    )}
                  </div>
                  {editing === p.from ? (
                    <EditForm
                      pick={p}
                      found={found}
                      {...periods}
                      busy={busy}
                      onCancel={() => setEditing(null)}
                      onSave={async (wording) => {
                        if (await change(p.from, wording)) setEditing(null);
                      }}
                    />
                  ) : (
                    <ChangeText pick={p} found={found} {...periods} />
                  )}
                </li>
              );
            })}
          </ol>
          <div className="flex flex-wrap items-center gap-3 mt-2">
            <button type="button" disabled={busy || editing !== null || chosen.length === 0} onClick={publish} className={BUTTON}>
              Publish {chosen.length || ""} picked
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => (confirming ? void act(() => send(`${API}?id=${item.id}`, { method: "DELETE" })) : setConfirming(true))}
              className={`${BUTTON} ${confirming ? "text-ast-pink" : ""}`}
            >
              {confirming ? "Delete for good" : "Delete draft"}
            </button>
            <span role="status" className="text-[11px] text-ast-muted">
              {editing !== null ? "Save or cancel your edit to publish." : acting ? "Working..." : busy ? "Saving..." : saved ? "Saved. Not published yet." : ""}
            </span>
          </div>
        </>
      )}
      {error && <p role="alert" className="text-[11px] mt-2 text-ast-pink">{error}</p>}
    </details>
  );
}

/** `version` changes when a new draft is saved, which reloads the list. */
export default function EarningsDrafts({ version }: { version: number }) {
  const [items, setItems] = useState<AdminComparison[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch(API, { cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `Server error ${res.status}`);
      setItems(data.comparisons as AdminComparison[]);
      setError(null);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Failed");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, version]);

  // Newest report first from the server; the draft that has waited longest goes on top.
  const waiting = items?.filter((i) => !i.changes).reverse();
  const published = items?.filter((i) => i.changes);
  const list = (title: string, shown: AdminComparison[]) => (
    <>
      <h4 className="text-[10px] font-mono text-ast-muted uppercase tracking-wider">{title} ({shown.length})</h4>
      <div className="divide-y divide-ast-border">
        {shown.map((item) => (
          <Draft key={`${item.id} ${item.publishedAt}`} item={item} onChanged={load} />
        ))}
      </div>
    </>
  );

  return (
    <div className="border-t border-ast-border pt-3 mt-4">
      {error && <p role="alert" className="text-[11px] mb-2 text-ast-pink">{error}</p>}
      {waiting && list("Waiting for you", waiting)}
      {waiting?.length === 0 && <p className="text-xs text-ast-muted mt-2">No drafts waiting.</p>}
      {!!published?.length && <div className="mt-4">{list("Published", published)}</div>}
    </div>
  );
}
